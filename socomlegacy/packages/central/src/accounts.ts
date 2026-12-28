import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { GUEST_ID_FIRST } from './guestId';
import { limitAddressKey } from './hostAddresses';
import { argon2Hasher, HashQueueFull, type PasswordHasher } from './passwordHash';
import type { EntryRules, HandedBy, Links, LinksOf, MadeBy, PlayerNotice, Refused, Unlinked, VouchedBy } from './edition';
import { fitsField, nameKey, StoreError, WIDTHS, type RememberToken, type ServiceStore, type SessionRoll, type SessionRow } from './serviceStore';
import { accountNameRefusal, nameLookalikeKey } from '../../viewer/src/accountName';   // NAMES-MIDDLE: the page's rule too
import { looksLikeDeletedPlayerLabel } from './deletedNames';

/**
 * SVC-03: accounts and personas on the service side (research 132; R7 and its section 7 item 5, the owner,
 * 2026-10-01). A plain name and password; the server keeps only an argon2id hash of the password (in SVC-04's store);
 * SAVE PASSWORD: YES is a remember token the server issues and keeps only as a SHA-256, carried by an HttpOnly cookie
 * (`accountHttp.ts`), never the password. The answers are the Medius statuses the console's callbacks read (research
 * 97 R97.5: success or failure, plus the codes a callback tests): the AccountLogin callback `FUN_002eefa0`
 * (D:L191163-191182) tells AccountNotFound, AccountLoggedIn and InvalidPassword apart; the registration callback
 * `FUN_002eeb50` (D:L190998-191010) reads success or failure only. This module never logs and never holds a password
 * past the call that hashes or checks it.
 */

/** The statuses this service answers with, as `MediusCallbackStatus` numbers them (`RT.Common/Types.cs:68-136`). */
export const MEDIUS = {
  Success: 0,
  /** A create for a taken name (Types.cs:71); the console's registration callback reads it as a failure. */
  AccountAlreadyExists: -999,
  /** A login for no such account (:72); `FUN_002eefa0` posts its state 10 for it (D:L191165-191168). */
  AccountNotFound: -998,
  /** A login of an account already logged in (:73); MP_PLAYER_LOGGED_IN (D:L191169-191173), UIMnLOC 543. */
  AccountLoggedIn: -997,
  /** A login refused past the attempt limit (:75): any other failure, MP_MEDIUS_ERROR "Login Failure" (D:L191180-191182). */
  LoginFailed: -995,
  /** A create refused for its fields (:76); read as a failure (`FUN_002eeb50`). */
  RegistrationFailed: -994,
  /** A wrong password or remember token (:92); MP_INVALID_PASSWORD (D:L191174-191178), UIMnLOC 545. */
  InvalidPassword: -978,
} as const;

/**
 * PASSWORD_MAXLEN (`RT.Common/Constants.cs:16`): the login request carries the password in +0x46:32 and the name in
 * +0x26:32 (`FUN_002eede0` D:L191136-191140, a 0x66-byte request), terminated at width - 1 (research 131 R131.1).
 */
export const PASSWORD_WIDTH = 32;

/** The argon2id parameters (R7), owned by `passwordHash.ts` beside the hash itself. */
export { ARGON2ID_PARAMS } from './passwordHash';

/** A remember token's bytes: 256 bits from the CSPRNG (R7: "a long random token"). A server policy. */
export const REMEMBER_TOKEN_BYTES = 32;

/*
 * SVC-03a (W18.R9; research 132 §8): the remember token's life -- rolling, rotating, capped. A server policy with no
 * original behind it (the console kept the password on its card, R7; a labelled adaptation under OT.R27, the modern
 * network). The owner ruled the direction on H178, 2026-10-11 ("yes, give cookies a longer rotating duration (whatever
 * is commonly accepted and somewhat secure)"); each figure below is the seat's under those words, named `*_OWNER`, with
 * the practice it follows.
 */

/**
 * The rolling idle window: a chain unused this long is refused and dropped at its next presentation (and by `sweep`);
 * each accepted use extends it, and the cookie's `Max-Age` (`accountHttp.ts`) is re-sent at each use, so the browser's
 * copy rolls with it (R7 section 7 item 5: "expires a token that has gone unused for a period"). The practice: the idle
 * timeout of the OWASP Session Management Cheat Sheet ("Session Expiration", idle timeout). The figure, 90 days, the main
 * controller's under OT.R288 (ROLLING-SIGN-IN part B; 30, W18.R9's, before it: research 132 §7).
 */
export const REMEMBER_TOKEN_IDLE_MS_OWNER = 90 * 24 * 60 * 60 * 1000;

/**
 * Rotation: a token presented this long or more after its own issue (`created`) is replaced at that login by a fresh
 * one of the same chain, the old one rotated out. The practice: the rotating persistent-login token (a new token at
 * each use of the old, the series kept; refresh-token rotation in the OAuth 2.0 Security Best Current Practice, RFC
 * 9700); once a day rather than at every use, so parallel tabs seldom race a rotation. The figure, 24 h, the seat's
 * (W18.R9).
 */
export const REMEMBER_ROTATE_AFTER_MS_OWNER = 24 * 60 * 60 * 1000;

/**
 * The rotation's grace: for this long after a rotation the token it replaced is still accepted and answered with the
 * chain's newest token, never rotated a second time. It covers a parallel tab that sent the old cookie before the
 * rotation's reply arrived, and a reply lost on the way when the browser retries inside the grace: the retry finds the
 * lost reply's session still open (`SESSION_SILENT_MS_READING` since NU-16b; `SOCKET_TICKET_MS` before); a socket holding
 * it, it is answered AccountLoggedIn, but with the newest token as its cookie, and the browser holds the newest from then
 * on; no socket holding it, the retry takes it over (`SESSION_TAKEOVER_ADAPTATION`) and is answered with a ticket and the
 * newest token as its cookie. After the grace the old token is gone and its
 * presentation is the theft signal (the chain dropped, the password asked once): a browser that never received the
 * rotated cookie and did not retry within the grace is treated as a reuse, the practice's fail-safe (research 132
 * §8.2). The figure, 60 s, the seat's (W18.R9: "a short grace (60 s, parallel tabs)").
 */
export const REMEMBER_ROTATE_GRACE_MS_OWNER = 60_000;

/**
 * F4 of SVC-03a's review: how often `sweepSessions` (the server's one-second timer) also runs the remember-token sweep
 * (`sweep`: chains idle past REMEMBER_TOKEN_IDLE_MS_OWNER or at their REMEMBER_CHAIN_MAX_MS_OWNER cap), so a chain
 * whose browser never comes back leaves the store within an hour of its end; the first an hour after the start. A
 * server policy.
 */
export const REMEMBER_SWEEP_EVERY_MS = 60 * 60 * 1000;

/**
 * The absolute cap: a chain lives at most this long from the password login that began it (`chainBorn`, carried through
 * every rotation); past it the token is refused (InvalidPassword), the chain dropped, the cookie cleared, and the
 * password is asked again. The practice: the absolute timeout of the OWASP Session Management Cheat Sheet ("Session
 * Expiration"). The figure, one year, the main controller's under OT.R288 (ROLLING-SIGN-IN part B; 90 days, W18.R9's,
 * before it): the same as a live session's (SIGN_IN_PROVED_MAX_MS_OWNER).
 */
export const REMEMBER_CHAIN_MAX_MS_OWNER = 365 * 24 * 60 * 60 * 1000;
/** A remembered sign-in's last use is written at most this often: it decides REMEMBER_TOKEN_IDLE_MS_OWNER alone. A new or a rotated token is always written, before the answer. A server policy. */
export const REMEMBER_TOUCH_EVERY_MS = 60 * 60 * 1000;
/**
 * The right sign-ins of one account taken in SIGN_INS_WINDOW_MS_ADAPTATION -- a password, a remembered sign-in, another
 * service's word --; one more is asked to wait (`limited`), with the session, the remembered sign-in and its cookie left as
 * they are. A server policy; the figures are the owner's.
 */
export const SIGN_INS_MOST_ADAPTATION = 30;
export const SIGN_INS_WINDOW_MS_ADAPTATION = 10 * 60 * 1000;

/**
 * LANE-D D4 (product track, a browser adaptation's own bound, no original): the most VALID profiles `rememberedProfiles`
 * adds beside the signed-in account -- the cookies checked in id order, the adding stopped at this many that pass, so a
 * forged or stale cookie takes no place. Far above what a page files: the persona form holds
 * `PERSONA_LIST_ROWS` (3, ui `screens/personaCommands.ts`) a server. A chosen bound.
 */
export const REMEMBERED_PROFILES_MAX_ADAPTATION = 16;

/**
 * LANE-D D4 (product track, a browser adaptation's own bound, no original): the most remember cookies one request's
 * `rememberedProfiles` examines -- one account read each, and a hash for a stored account -- the lowest ids first; the
 * rest are never read. It bounds the work apart from REMEMBERED_PROFILES_MAX_ADAPTATION, so a header full of forged
 * `__Host-s2u_remember_<id>` names stays cheap; a live cookie past this many lower-id cookies is not seen. A chosen bound, four
 * times the profiles' cap.
 */
export const REMEMBERED_COOKIES_EXAMINED_MAX_ADAPTATION = 64;

/**
 * The attempt limit (R7: "the login endpoint ... limits attempts"): failed logins counted per address and per name
 * from that address in a window (an IPv6 address counted as its /64, `limitAddressKey`); at this many, either key
 * is refused.
 * LATER 381: a stranger's wrong tries must not lock a name's owner out, and a remember cookie's login is never refused
 * by the limit (its token is 32 random bytes: nothing to guess). [placeholder]
 */
export const LOGIN_ATTEMPTS_PLACEHOLDER = 10;
/** The attempt limit's window, from a key's first failure (see LOGIN_ATTEMPTS_PLACEHOLDER). [placeholder] */
export const LOGIN_WINDOW_MS_PLACEHOLDER = 15 * 60 * 1000;

/**
 * The create limit: creates (any outcome) counted per address in LOGIN_WINDOW_MS_PLACEHOLDER (an IPv6 address counted
 * as its /64, `limitAddressKey`, as the attempt limit's); at this many, the
 * address's next create is refused before any hash, so a client that floods creates with fresh names neither keeps the
 * hash busy nor grows the store without bound from one address. The number is the owner's open call, with the login
 * limit's (SVC-03's Owner calls: "the attempt limit's numbers"). [placeholder]
 */
export const CREATE_ATTEMPTS_PLACEHOLDER = 10;

/**
 * D9 (a): account creations in total in LOGIN_WINDOW_MS_PLACEHOLDER, beside the per-address CREATE_ATTEMPTS_PLACEHOLDER.
 * It bounds what creates cost the store and the hash. [placeholder]
 */
export const D9_CREATES_TOTAL_PLACEHOLDER = 30;

/**
 * FG-28 (OT.R55; OT.R26, beside D9_CREATES_TOTAL_PLACEHOLDER; product track): the forge's guests live at once, whatever
 * their addresses. Past it, `guest` answers `refused: 'full'` until a guest ends (`endGuest`, its idle bound, its
 * lifetime). Beside the per-address GUEST_PER_ADDRESS_PLACEHOLDER, it bounds what guests from many addresses hold in
 * memory and in the forge's seats. The figure, 256, is the seat's judgement: eight forge rooms of 32 seats (FG-29's
 * forge-only cap) all held by guests, far past a playtest's need, a few kilobytes of memory. [placeholder]
 */
export const GUEST_LIVE_TOTAL_PLACEHOLDER = 256;

/**
 * How long a login's ticket waits for the socket to claim it (SVC-03's design point: the cookie goes to the login
 * endpoint only, which answers with a short-lived ticket for the socket). An unclaimed ticket ends its session, so a
 * page closed between the login and the socket does not hold the account as logged in. A server policy.
 *
 * SVC-07a (research 159 §1): the ticket is also the session's bearer on `/lobby/*` (`sessionOf`) and at the match
 * socket's hello (`attach`); a session no socket holds lives this long from its last use -- the login, a lobby request,
 * a socket's close -- so a page in a briefing room keeps it by its requests (Lobby 0x49's keep-alive among them).
 *
 * NU-16b (2026-10-15; research 159 §1, §8): an account's unclaimed session no longer idles on this figure -- its idle
 * is SESSION_SILENT_MS_READING's (300 s). This stays the guest's idle bound (FG-28, OT.R55: the forge's guest, no
 * socket holding it for this long from its make or its last socket's close, claimed or not).
 */
export const SOCKET_TICKET_MS = 60_000;

/**
 * NU-16b (the merge controller's word, 2026-10-15, option (a); research 159 §1, §8): how long an account's session no
 * socket holds and no match socket ever claimed lives after its last use -- the login, a lobby request, a socket's close
 * (`detach`) -- before it ends (told, so the room service logs the account off). 300 s: Horizon's
 * `ClientLongTimeoutSeconds` (desktop@be557831:server/horizon-server/Server.Medius/Config/AppSettings.cs:101, set as
 * `LongTimeoutSeconds` at Server.Medius/Medius/Models/ClientObject.cs:229 and :385, read by `LongTimedout` and
 * `IsConnected` at :152-153), the time its Medius server
 * keeps a client it has heard nothing from -- a reimplementation's figure, not the original server's,
 * whose own is unread (ONL-32's transcript settles it). It replaces SOCKET_TICKET_MS (60 s, a server policy) for these
 * sessions: the owner's invitee's window, frozen by the browser at a match's end, sent nothing more and was logged off
 * 60 s after its last request, before the invite's lookup (NU-16's read). The cost, named: a page gone without its
 * logout held its name AccountLoggedIn (-997) for up to this long (since SESSION-TAKEOVER a login takes such a session
 * over at once, `SESSION_TAKEOVER_ADAPTATION`) -- the page's logout at a non-persisted `pagehide`,
 * sent `keepalive` (viewer `connectHost.ts`, `PAGEHIDE_LOGOUT_ADAPTATION`), ends it at once on a reload or a close.
 * Guests keep SOCKET_TICKET_MS. [placeholder: a reimplementation's figure -- the original's own lobby timeout is unread
 * (research 159 §8, ONL-32 settles it); the name kept as filed, the seat's call at NU-16b's review]
 */
export const SESSION_SILENT_MS_READING = 300_000;

/**
 * SESSION_TAKEOVER_ADAPTATION (SESSION-TAKEOVER, the owner's word, 2026-10-15; research 157 §6 item 3, 159 §1, §8): a
 * login whose secret is right -- a password (typed or browser-filled) or a remember token -- for an account that already
 * holds a session no socket holds (`sockets === 0`: no match socket and no map seat attached) ends that stale session,
 * told as an expiry is told (`onEnd`: the room service's logoff, the bridge's maps' seat, chat and friends forget it; its
 * row deleted with the sweep's batch), and logs in. A session a socket holds is still answered AccountLoggedIn (-997), as
 * before. A claimed session (`claimTicket`) is taken over the same way. Why: the owner's case -- a player who closes the
 * browser and opens it again, and signs in again, is answered -997, because the page's logout at `pagehide` (NU-16b,
 * viewer `connectHost.ts`, `PAGEHIDE_LOGOUT_ADAPTATION`) is best-effort: a whole-browser close, a crash, a phone
 * backgrounding, sleep or a back/forward-cache keep loses it, and the old session then waits `SESSION_SILENT_MS_READING`
 * (300 s). The lobby page holds no socket (it renews by requests, `LOBBY_KEEPALIVE_MS`), so a second window open in the
 * lobby only is taken over too: its next request is answered as a session lost (401), carrying
 * `SESSION_TAKEN_OVER_REASON` (`endedBy`) so the page can say the account signed in elsewhere. Guests are unchanged
 * (LOGIN never names one). A service adaptation (OT.R27): the original server's rule for a second login is unread -- the
 * console's session ended with its lobby connection, which the page does not have.
 */
export const SESSION_TAKEOVER_ADAPTATION = "a login with the right secret ends its account's session no socket holds and logs in; a session a socket holds is still -997" as const;

/**
 * PARKED_SEAT_NOT_HOLDING_ADAPTATION (LOGIN-CRASH, Trello k3r8P8nY, 2026-11-02; product track, a service adaptation under
 * OT.R27 beside SESSION_TAKEOVER_ADAPTATION): a seat whose socket closed without the page's `bye` is parked by its room
 * (match `server.ts` 'close' -> `Room.leave` -> `whenUnparked`, OT.R59 / NET-RES.R4) for `SEAT_HOLD_MS_ADAPTATION` (180 s
 * from its last frame), and its `left` -- this process's `detach`, a host's `seatReleased` -- waits for the park's end. Until
 * this, that parked seat counted as a socket holding the session, so a crashed page's account was answered AccountLoggedIn
 * (-997) for those three minutes (the server's log of 2026-11-01: refused from 00:18:49 to 00:21:38). Now a parked seat
 * -- `park` here, or a host's report naming it (`ReportedGame.parked`, the directory's `holdLive`, `remoteLive`) -- does
 * not hold the session against a login with the right secret: the takeover ends it as a stale one. A connection the server
 * has not yet heard close still holds (a vanished network is heard at the heartbeat's `PEER_SILENCE_MS_PLACEHOLDER`, 20 s);
 * the seat itself stays held for its page's retry (NET-RES.R4 unchanged), and the session never idles out under it. The
 * -997 for a seat with a live connection is the original's answer to a second login (research 132 R132.1) and stays.
 * PR #649 P2: the session the takeover ends leaves this process's parked maps' seat its room token (the bridge's
 * `sessionEnded` keeps the hold while a seat of it is parked), so the new session's hello there resumes that seat --
 * one seat an account, never a second beside the parked one. New with it: during that park the new session's hello to
 * another maps' room or a lobby game is refused ALREADY_SEATED until the park ends (before this fold the ended session's
 * hold was dropped, so the new session could sit elsewhere while the parked seat stayed in its room).
 */
export const PARKED_SEAT_NOT_HOLDING_ADAPTATION = 'a parked seat (its socket closed without a bye) does not hold its session against a login with the right secret' as const;

/**
 * SESSION-TAKEOVER's fold (the merge controller's condition, 2026-10-15): the reason a displaced ticket's next bearer
 * request is answered with -- the lobby endpoint's 401 carries `{ reason: SESSION_TAKEN_OVER_REASON }` (`lobbyHttp.ts`,
 * `bearerIdentify`), so the page that held it says the account signed in elsewhere rather than only the original's
 * connection-failure dialog (viewer `connectHost.ts`, `SIGNED_IN_ELSEWHERE_ADAPTATION`). Answered only to a request that
 * carries the displaced ticket itself, until that session's own absolute end (`SESSION_ABSOLUTE_LIFETIME_MS` from its
 * login); one remembered per account (a later takeover replaces it); in memory only, so a restart forgets it and the 401
 * then carries no reason. Part of the service adaptation above; the console has no such answer.
 */
export const SESSION_TAKEN_OVER_REASON = 'taken-over' as const;

/*
 * OPS-A2 (the OPS lane, WM-40; the 2026-10-30 account-ban plan's AB.R1, task AB-2; product track, an adaptation -- a
 * service ban has no original: the original's servers are gone and no capture shows one).
 */

/**
 * ACCOUNT_BANNED_STATUS_ADAPTATION: a sign-in of an actively banned account whose secret (a password or a remember token)
 * is right is answered MediusPlayerBanned (-972; the name the console's own status table gives it, `FUN_002f4300`
 * D:L194356-194523, ui `manageRosterLeaderCommands.ts`; central's `LOBBY_STATUS.PlayerBanned`). The console's AccountLogin
 * callback tells only -998, -997 and -978 apart and shows any other status as its plain "Login Failure"
 * (`FUN_002eefa0` D:L191179-191182; ui `lobbyClient.ts` `LOGIN_FAILURE_TEXT`), and the modern panel shows an unknown
 * status as "Sign-in failed. Try again" (viewer `modern/session.ts` `loginError`): so a page older than this task shows a
 * plain failure, never a wrong password that would make it ask for the password again or forget a saved one.
 */
export const ACCOUNT_BANNED_STATUS_ADAPTATION: number = -972;

/**
 * ACCOUNT_BANNED_REASON: the reason a ticket whose session a ban ended is answered with (`endedBy`; the lobby endpoint's
 * 401 carries `{ reason }`, `lobbyHttp.ts` `bearerIdentify`), beside SESSION_TAKEN_OVER_REASON and kept as it is: until
 * that session's own absolute end, in memory only, one per account.
 */
export const ACCOUNT_BANNED_REASON = 'banned' as const;
/**
 * KICKED_REASON (MODERATION-CORE, W10 phase 1, LATER 1682; product track, an operations adaptation -- no original): the
 * reason a ticket whose session an operator's kick ended is answered with (`endedBy`), kept as ACCOUNT_BANNED_REASON is.
 */
export const KICKED_REASON = 'kicked' as const;

/*
 * LATER 2042, THE STAFF PASSWORD RESET (the owner's word R543; the design taken by R545; product track, an operations adaptation of our own
 * accounts service -- the original's servers had no such act and no capture shows one). `resetPassword` replaces the
 * stored hash, drops every remember chain and ends the live session. What it keeps is in memory only, so a restart
 * fails CLOSED: no password works until staff reset again.
 * R552 (the controller's ruling): the hash the reset replaced is kept
 * on the in-memory entry only (never in the store, an audit row, a log line or an answer; gone with the entry: at the claim,
 * the window's end or a restart), and a typed password that matches it is answered as an ordinary wrong password.
 */

/** R552: a claim whose typed password is the account's old one (`claim`): refused as an ordinary wrong password. */
const OLD_PASSWORD = 'old' as const;

/**
 * PASSWORD_RESET_WINDOW_MS_ADAPTATION: how long a staff password reset stands (the controller's ruling on R543 (d)). Past
 * it, every password is answered as an ordinary wrong one.
 */
export const PASSWORD_RESET_WINDOW_MS_ADAPTATION = 60 * 60 * 1000;
/** The bytes of the random secret whose hash stands in for a cleared account's password (never kept, never logged). */
export const PASSWORD_RESET_SECRET_BYTES = 32;

/**
 * LATER 2042: a `messages` entry of the sign-in answer about the account's password -- beside the
 * notices (`PlayerNotice`), the kind `password` (ui `moderationWords.ts` says it). `id` is the sign-in's time in
 * ms: a whole number from 1, as the page's reader asks, far above every `player_messages` row id, so the page's toast
 * (`modMessageSay`, which keys its say by the id) never meets a moderation message's say under it. An older page drops an
 * unknown kind.
 */
export interface PasswordSetShown { id: number; kind: 'password'; at: number; until: null }

/**
 * LATER 2042: a cleared account's in-memory entry (`AccountService.cleared`): its window's end on the wall clock (`until`,
 * the time staff were told), the same end on the monotonic clock (`end`, fold 4: `AccountServiceOptions.mono`), its
 * stand-in, R552's old hash. The window is open only while BOTH clocks say so (`windowOpen`).
 */
interface ClearedEntry { until: number; end: number; mark: string; old?: string }

/**
 * LATER 2042 fold 4 (Codex at 557d6c8e98, medium): a cleared entry's window is open at wall time `now` and monotonic time
 * `mono` only when neither clock says it ended -- fails closed: the wall clock past `until` (what staff were told), the
 * monotonic clock past `end` (a host clock stepped back cannot lengthen it), or the wall clock earlier than the window's
 * start (review N2's check, kept: with the monotonic end it no longer bounds the length, but it still fails closed on a
 * step back, and it costs an honest claim only after a backward step, which staff answer by resetting again).
 */
function windowOpen(e: ClearedEntry, now: number, mono: number): boolean {
  return now < e.until && now >= e.until - PASSWORD_RESET_WINDOW_MS_ADAPTATION && mono < e.end;
}

/** LATER 2042: `resetPassword`'s answer -- the window's end and how many connections it unlocked (`forgive`), or why nothing changed. */
export type PasswordResetAnswer = { outcome: 'reset'; until: number; unlocked: number } | { outcome: 'unknown account' | 'banned' | 'linked' };
export type StaffUnlinkAnswer = { outcome: 'unlinked' | 'not linked' | 'banned' | 'link changed' };

/** Why a ticket names no session, when the accounts know (`endedBy`). */
export type SessionEndReason = typeof SESSION_TAKEN_OVER_REASON | typeof ACCOUNT_BANNED_REASON | typeof KICKED_REASON;

/**
 * What a banned sign-in's answer shows of its ban: its end (ms, exclusive; null: permanent) and, only when the ban's
 * `whyPublic` is set, its reason. The evidence, the operator's name and a reason not public never leave central.
 */
export type BanShown = Refused;

/**
 * HARD-SEAT (OT.R26), since ROLLING-SIGN-IN (OT.R288, the owner's
 * word of 2026-12-24: "Every time a player uses it, their sign-in renews") counted from the last RENEWAL. Whatever its use
 * -- requests, keep-alives, sockets holding it -- a session ends this long after its login or its last `renew`, which takes
 * its browser's own cookie. A seat in
 * a running match holds the end back (`MATCH_HOLD_MS_ADAPTATION`). Its end is the session's end as any other (`onEnd`: logged off the room
 * service, its seats freed), and the page meets it as today: the keep-alive's 401, connect's state 2 (UIMnLOC 450).
 * No original (the console held a TCP session; Sony's lifetime is unobservable). A server policy.
 */
export const SESSION_ABSOLUTE_LIFETIME_MS = 12 * 60 * 60 * 1000;

/**
 * ROLLING-SIGN-IN: however often it is renewed, a sign-in ends this long after a password or another service's word was last given for it.
 * The figure, one year, the main controller's under OT.R288 ("The length and the rest of the engineering are up to you").
 */
export const SIGN_IN_PROVED_MAX_MS_OWNER = 365 * 24 * 60 * 60 * 1000;
/** ROLLING-SIGN-IN: a renewal cookie's bytes, from the CSPRNG. A server policy. */
export const RENEW_TOKEN_BYTES = 32;
/** ROLLING-SIGN-IN: a renewal said again within this is answered as the one before it, nothing written or moved: the session stands where that one left it. What ends the session ends this with it. A page renews once an hour. */
export const RENEW_REPEAT_MS_ADAPTATION = 60 * 1000;
/**
 * ROLLING-SIGN-IN ("Nobody gets put out mid-match because a sign-in ran out"): a session past its end whose seat is in a
 * running match (`AccountServiceOptions.playing`) is given this long more, again and again until the match is over; it ends
 * then, if it was not renewed. In steps, not open-ended, so that a restart of central in that match keeps it too and it
 * still ends soon after. A server policy.
 */
export const MATCH_HOLD_MS_ADAPTATION = 10 * 60 * 1000;
/**
 * ROLLING-SIGN-IN: the same for a seat in an endless room, whose host's report shows no map's end (`ReportedStanding`: a
 * respawn room's `round` stays 1): at most one map's full length, `RESPAWN_ROUND_SECONDS`.
 */
export const ROOM_HOLD_MS_ADAPTATION = 1200 * 1000;
/**
 * ROLLING-SIGN-IN: the cookie that renews an account's live session, one an account; it ends with the browser (no
 * Max-Age, `accountHttp.ts` `renewCookie`), whatever Remember me says. `__Host-` as the remember cookie's.
 */
export const renewCookieName = (accountId: number): string => `__Host-s2u_live_${accountId}`;

/**
 * NET-DRAIN (OT.R38 / H117, "keep logins"; research 223 §7): how often a session's last uses are written to the store,
 * in ms -- a bearer request is no store write (each commit costs about 7 ms of DELETE/FULL on the rooms' thread, research
 * 223 §5.1); the uses since the last write go in one batch at the next sweep this long after it, and at the stop
 * (`flushSessions`). The stored last use is the record's; a restored session's idle clock starts at the start. A server
 * policy.
 */
export const SESSION_TOUCH_FLUSH_MS = 30_000;
/** What the sweep owes and goes on failing (a deleted account's log-off, a ban) is logged at its first try and at every one of these. An adaptation. */
export const OWED_SAID_EVERY = 60;
/** A fault as the service logs it: a store's code, else its class -- never its text. */
const faultName = (e: unknown): string => (e instanceof StoreError ? e.code : e instanceof Error ? e.constructor.name : typeof e);
/** The lines it is logged with. */
const BAN_OWED_LINES = {
  hello: 'an account check owed: it could not be done at a host\'s hello',
  found: 'an account check after a host\'s hello is not carried out yet',
} as const;

/**
 * NET-DRAIN: the longest wait between the sweep's tries while the store refuses the sessions' write, in ms -- the tries
 * double from one second to this, so a lock held by a live `.backup` (each try waits 250 ms on the rooms' thread) costs
 * a try now and then, not every second. The stop's flush always tries. A server policy.
 */
export const SESSION_FLUSH_RETRY_MAX_MS = 30_000;

/*
 * FG-28 (W19.R6; the owner's ruling OT.R55, its two clauses binding): the account-backed guest, a forge feature only,
 * never on the card. A product-track adaptation (OT.R53): a service of our own server with no original behind it; the
 * game's LOGIN, ladder, stats and card are unchanged for every account that is not a guest. The figures below with no
 * owner's word behind them are named placeholders (research 132 §7).
 */

/** A guest's name: this prefix and a number (OT.R55, verbatim: "a generated name (`Guest-<n>` ...)"). */
export const GUEST_NAME_PREFIX = 'Guest-';

/**
 * The guests one address may be given in GUEST_WINDOW_MS_PLACEHOLDER (OT.R26: "rate-limited per address"): every ask
 * counts, whatever its outcome; at this many, the address's next ask is refused until its window ends. The figure
 * follows the create limit's (CREATE_ATTEMPTS_PLACEHOLDER); the owner's call with it. [placeholder]
 */
export const GUEST_PER_ADDRESS_PLACEHOLDER = 10;

/** The guest limit's window, from an address's first ask (see GUEST_PER_ADDRESS_PLACEHOLDER). [placeholder] */
export const GUEST_WINDOW_MS_PLACEHOLDER = 15 * 60 * 1000;

/**
 * The names one ask draws before it gives up (`guest`'s `refused: 'names'`): the number goes on from the last drawn,
 * past every stored account's and live guest's name, so this bounds one ask's store reads, never the names. A server
 * policy.
 */
export const GUEST_NAME_TRIES = 64;

export { GUEST_ID_FIRST, isGuestId } from './guestId';

/**
 * The cookie that carries an account's remember token: one per account, so each persona of a card keeps its own. The
 * `__Host-` prefix (the owner's R3216): a browser keeps a cookie of this name only from this
 * host, with Secure, no Domain and `Path=/`, so no other host of the site can plant or shadow it. The old name,
 * `s2u_remember_<id>` at `Path=/account`, is not read: a browser holding only it was signed out once at this change.
 */
export const rememberCookieName = (accountId: number): string => `__Host-s2u_remember_${accountId}`;

/**
 * R3224: the remember cookie's name before R3216, `s2u_remember_<id>` at `Path=/account`. Never read for its token: a
 * remember sign-in that presents it (and no cookie of the name read) is answered with its clear (`LoginResult.oldCookie`).
 */
export const oldRememberCookieName = (accountId: number): string => `s2u_remember_${accountId}`;

export interface LoginRequest {
  name: string;
  /** The page will acknowledge this sign-in's moderation messages after display. */
  deferMessages?: boolean;
  /** The typed password; absent when a saved persona logs in with its cookie. */
  password?: string;
  /** The request's cookies by name (`accountHttp.ts` parses them). */
  cookies?: Readonly<Record<string, string>>;
  /** The persona's SAVE PASSWORD. */
  savePassword: boolean;
  /**
   * ROLLING-SIGN-IN: the page sends its cookies to be given the renewal cookie. A sign-in without SAVE PASSWORD then
   * neither reads nor clears the remember cookies it carries. Absent: a page of before this; no renewal cookie.
   */
  rolling?: boolean;
  /** The client's address, one key of the attempt limit. */
  address: string;
}

/** A cookie to set (`value` a token) or to clear (`value` null). */
export interface CookieChange { name: string; value: string | null }

export interface LoginResult {
  status: number;
  /** On success: the ticket the socket claims (`claimTicket`). */
  ticket?: string;
  /** The remember cookie to set or clear, or null to leave it as it is. */
  cookie: CookieChange | null;
  /** ROLLING-SIGN-IN: on success, the renewal cookie to set (`renewCookieName`); absent where the page did not ask (`LoginRequest.rolling`). */
  renewal?: CookieChange;
  /**
   * R3224: the old-name cookie (`oldRememberCookieName`) the request carried for this account, to clear at its old Path
   * (`accountHttp.ts` `oldRememberClear`); absent when it carried none.
   */
  oldCookie?: string;
  /** Refused by the attempt limit. */
  limited?: true;
  /** With `limited`, where the secret was right: how long to wait, in seconds; else `loginWaitS` says it. */
  waitS?: number;
  /** SESSION_TAKEOVER_ADAPTATION: on success, the account's stale session (no socket holding it) was ended for this one. */
  tookOver?: true;
  /** OPS-A2: with ACCOUNT_BANNED_STATUS_ADAPTATION only, what the answer shows of the ban (`BanShown`). */
  ban?: BanShown;
  /**
   * MODERATION-CORE (LATER 1682): on success, the account's moderation messages not yet told at a sign-in, told once; absent when none.
   * LATER 2042: and `PasswordSetShown`, when there is one.
   */
  messages?: (PlayerNotice | PasswordSetShown)[];
}

export interface AccountServiceOptions {
  /** The clock in ms (tests set it). */
  now?: () => number;
  /**
   * LATER 2042 fold 4: a monotonic clock in ms, never stepped by the host's time (default `performance.now`; tests drive
   * it). Only a cleared account's window reads it (`ClearedEntry.end`), beside the wall clock.
   */
  mono?: () => number;
  /** PSYNC-2: the edition's entry rules (`edition.ts`): who is refused, what a sign-in is told, and a sign-in told to it. */
  entry: Pick<EntryRules, 'account' | 'accountSeated' | 'address' | 'signedIn' | 'signInNotices' | 'noticesShown' | 'passwordSet'>;
  /** PSYNC-2: the edition's linked accounts, made here before a saved session comes back. */
  links: LinksOf;
  /**
   * Told each time a session ends -- a logout, an idle expiry -- with its account (SVC-07a: `main.ts` logs the account
   * off the room service, so its seat and the games it hosts end with its session; SVC-06's review).
   */
  onEnd?: (accountId: number, tookOver?: boolean) => void;   // HS-085: true, a login of the same account took the session over
  /** The game the account sits in by the lobby's record, for the log of a seat ended with no session. Absent: none known. */
  gameOf?: (accountId: number) => number | null;
  /**
   * The password hasher (`passwordHash.ts`): by default argon2id off the game's thread, through the process's one bounded
   * queue. Tests hand a stub.
   */
  hasher?: PasswordHasher;
  /**
   * NET-DRAIN: how often the sessions' last uses are written (`SESSION_TOUCH_FLUSH_MS` by default); `Infinity` writes them
   * only at an explicit `flushSessions` (a test that runs simulated hours of uses and is not about their persistence).
   */
  touchFlushMs?: number;
  /** NET-DRAIN: the log, for a flush the store refused (one line when it starts failing, one when it writes again). */
  log?: (entry: Record<string, unknown>) => void;
  /**
   * SA-6 (SA.R18, seat custody): whether a host holds the account's seat (the directory's `heldBy`, fed by the control
   * link's `seatHeld` / `seatReleased`). Such a hold is counted as a socket holding the session: SESSION-TAKEOVER answers
   * -997 while it lasts, and the session never idles out under it. Absent: only this process's sockets count, as before.
   */
  remoteHeld?: (accountId: number) => boolean;
  /**
   * PARKED_SEAT_NOT_HOLDING_ADAPTATION: whether a host's hold of the account's seat has a live connection behind it (the
   * directory's `holdLive`: held, and not reported parked). Read by SESSION-TAKEOVER only; the idle reads `remoteHeld`.
   * Absent: `remoteHeld`'s answer (a hold holds, as before).
   */
  remoteLive?: (accountId: number) => boolean;
  /**
   * ROLLING-SIGN-IN: whether the account's seat -- live, parked or kept -- is in a running match (`match`), in an endless
   * room or another whose match's end central is not told (`room`), or neither. Absent: neither.
   */
  playing?: (accountId: number) => 'match' | 'room' | null;
}

/** ROLLING-SIGN-IN: a renewal's answer -- renewed; no live session of that ticket; no right cookie, a ban or a proof too old (the session is left as it was); or past the attempt limit. */
export interface RenewResult {
  outcome: 'renewed' | 'no-session' | 'refused' | 'limited';
  /** The renewal cookie to set, when the browser is given one anew. */
  cookies: CookieChange[];
  /** Part B: the remember cookie to set, when this renewal rotated its chain (or answered one rotated out a moment ago). */
  remember?: CookieChange;
}

/**
 * A live session: the account a ticket names (SVC-07a's bearer). FG-28: `guest` marks a guest's (OT.R55), answered only
 * to the forge's calls (`sessionOf(ticket, { guests: true })`, `attach`).
 */
export interface SessionAccount { accountId: number; name: string; guest?: true }

/**
 * `key` is the ticket's SHA-256 (the store's and the maps' key: the ticket itself is held by the page only);
 * `issued` the session's last use (the login, a bearer request, a socket's close; FG-28b: a guest's, its make or a
 * socket's close only -- its bearer requests are no use); `sockets` the match sockets that
 * hold it now (`attach` / `detach`), while which it never idles out; `born` its login and `expires` its end,
 * `SESSION_ABSOLUTE_LIFETIME_MS` after it or its last renewal. ROLLING-SIGN-IN: `renew` its renewal cookie's SHA-256 (null:
 * none given), `proved` when its secret was last given, `overdue` when its end first came and a seat held it back. FG-28: `guest` is a guest's name (OT.R55) -- the session
 * of no stored account, held in memory only: never in `puts`, `touched` or `drops`, so never a store row.
 * PARKED_SEAT_NOT_HOLDING_ADAPTATION: `parked` -- how many of `sockets` are parked seats (`park`), no connection behind them.
 */
interface Session {
  accountId: number; key: string; claimed: boolean; issued: number; sockets: number; parked?: number; born: number; expires: number; guest?: string;
  renew: string | null; proved: number; overdue?: number;
  /** ROLLING-SIGN-IN: its last renewal, ms (`RENEW_REPEAT_MS_ADAPTATION`); in memory only. */
  renewedAt?: number;
  /** ROLLING-SIGN-IN: the remember token its renewal rotated to, and the hash of the one before, until the browser shows the new one (`handedAgain`); in memory only. */
  handed?: { from: string; token: string };
  /** One launcher handoff. null for password/remember, the issuing session of an identity's.
   * Absent for guests, restored sessions (no provider grants survive a restart), and after use. */
  handoffIssuer?: symbol | null;
  /** Only on the issuing session, never persisted. Empty once acknowledged. */
  loginMessageIds?: number[];
}

/**
 * FG-28: a guest's ask answered (`AccountService.guest`) -- the guest's ticket, id and name, or a refusal: `limited`
 * past GUEST_PER_ADDRESS_PLACEHOLDER from the address in its window, `full` while GUEST_LIVE_TOTAL_PLACEHOLDER guests
 * live, `names` when GUEST_NAME_TRIES draws found no free name.
 */
export type GuestAnswer =
  | { ok: true; ticket: string; accountId: number; name: string }
  | { ok: false; refused: 'limited' | 'full' | 'names' };
/** RESET-LIFTS-LOCK: one name's part of a key's failures. A reset drops it whole, so an attempt counted in a dropped one is known by identity. */
interface NameTally { failures: number }
/**
 * One key's count in its window. RESET-LIFTS-LOCK: `names`, on a login's keys only, says how many of `failures` each name
 * (`nameKey`) took, so a staff reset gives back one name's and leaves a guess at any other account counted (`forgive`).
 */
interface Attempts { failures: number; since: number; names?: Map<string, NameTally> }

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const sameText = (a: string, b: string): boolean => {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
};

/** SVC-03a: the chain (its token row) whose live token or rotated-out hashes hold `hash`, compared in constant time. */
const chainOf = (tokens: readonly RememberToken[], hash: string): RememberToken | undefined =>
  tokens.find((t) => sameText(t.hash, hash) || t.retired.some((r) => sameText(r, hash)));

/**
 * SVC-03a: whether `hash`, rotated out of `chain`, is in its grace -- the last hash rotated out (the token the chain's
 * current one replaced) within REMEMBER_ROTATE_GRACE_MS_OWNER of that rotation (the current token's `created`).
 */
const inGrace = (chain: RememberToken, hash: string, now: number): boolean => {
  const last = chain.retired[chain.retired.length - 1];
  return last !== undefined && sameText(last, hash) && now - chain.created < REMEMBER_ROTATE_GRACE_MS_OWNER;
};

export interface CreateResult {
  status: number;
  /** Refused by the create limit. */
  limited?: true;
  /** Refused by the edition's address rule. For the log line only. */
  addressBanned?: true;
  /**
   * NAMES-MIDDLE: refused for its name's characters or spacing (`viewer/src/accountName.ts`
   * `ACCOUNT_NAME_CHARACTERS_ADAPTATION`), the status RegistrationFailed. For the log line; the HTTP answer is the status alone.
   */
  refused?: 'characters' | 'spacing';
}

/** SVC-03a: a sign-out's answer -- whether the ticket named a live session, and the remember cookies to clear. */
export interface SignOutResult { ok: boolean; cookies: CookieChange[] }

/** LATER 2355: a profile's forget (`AccountService.forgetRemembered`) -- the cookie to clear (null unless its token's chain went), and whether a chain went. */
export interface ForgetResult { cookie: CookieChange | null; dropped: boolean }

/**
 * A remember cookie's name (`rememberCookieName`) back to its account id, or null for any other cookie -- the exact
 * `__Host-` case only: the old `s2u_remember_<id>` and a case variant of the prefix are no remember cookie.
 */
const REMEMBER_COOKIE = /^__Host-s2u_remember_([1-9]\d{0,15})$/;

/** ROLLING-SIGN-IN: a renewal cookie's account id (`renewCookieName`). */
const RENEW_COOKIE = /^__Host-s2u_live_([1-9]\d{0,15})$/;

/** Whether `cookies` carry any remember cookie, by name only -- LATER 400's journal field and the lookup's first test. */
export function presentsRememberCookie(cookies: Readonly<Record<string, string>> | undefined): boolean {
  return cookies !== undefined && Object.keys(cookies).some((n) => REMEMBER_COOKIE.test(n));
}


export class AccountService {
  private readonly now: () => number;
  /** LATER 2042 fold 4: the monotonic clock (`AccountServiceOptions.mono`). */
  private readonly mono: () => number;
  private readonly onEnd: (accountId: number, tookOver?: boolean) => void;
  private readonly gameOf: (accountId: number) => number | null;
  private readonly entry: AccountServiceOptions['entry'];
  /** PSYNC-2: the accounts that belong to an identity elsewhere (`./edition.ts`). */
  readonly links: Links;
  private readonly remoteHeld: (accountId: number) => boolean;
  private readonly remoteLive: (accountId: number) => boolean;
  private readonly playing: (accountId: number) => 'match' | 'room' | null;
  /**
   * Live sessions by their ticket's SHA-256, and each account's one session. Kept in the store too (NET-DRAIN, schema 2's
   * `sessions`): loaded at the start, so a restart logs no page out.
   */
  private readonly byTicket = new Map<string, Session>();
  /** NET-DRAIN: the sessions' last uses not yet written (`SESSION_TOUCH_FLUSH_MS`), and when they last were. */
  private readonly touched = new Map<string, number>();
  private lastFlush: number;
  private readonly touchFlushMs: number;
  private readonly log: (entry: Record<string, unknown>) => void;
  /** NET-DRAIN: the last flush was refused (logged once, until one is written again). */
  private flushFailing = false;
  /** NET-DRAIN: while refused, the sweep's next try and the wait before it (doubling to SESSION_FLUSH_RETRY_MAX_MS). */
  private retryAt = 0;
  private retryMs = 0;
  /**
   * NET-DRAIN: the rows not yet written -- a login's (`puts`) and an expiry's delete (`drops`) -- written with the last uses
   * in the sweep's one batched transaction (`flushSessions`), never on a request's path: a synced commit is 5-7 ms on the
   * thread that ticks the rooms (research 223 §5.1). A refused write keeps them all for the next sweep.
   */
  private readonly puts = new Map<string, SessionRow>();
  /** LATER 2042 (review B): each delete's account kept beside its hash, so a reset finds its account's rows. */
  private readonly drops = new Map<string, number>();
  /** ROLLING-SIGN-IN: the renewals not yet written, written in the same batch; a session's end forgets its own (`end`). */
  private readonly rolls = new Map<string, SessionRoll>();
  private readonly byAccount = new Map<number, Session>();
  private readonly attempts = new Map<string, Attempts>();
  /** Logins past the limit check and not yet answered, per key: what bounds the hash queue (no window, no reset). */
  private readonly inFlight = new Map<string, number>();
  /** When `attempts` was last swept of keys whose window has ended. */
  private lastPrune = -Infinity;
  /**
   * SVC-03a: each rotation of the last `REMEMBER_ROTATE_GRACE_MS_OWNER`, by the rotated-out hash -- the fresh token, so
   * a presentation of the old one in the grace is answered with it. In memory only, never in the store (which keeps
   * hashes only), each entry dropped at its grace's end (by `sweepSessions` within the second, or a login before it);
   * a restart forgets them, and the old token in the grace is then
   * accepted with the cookie left as the rotation set it.
   */
  private readonly rotatedTo = new Map<string, { token: string; until: number }>();
  /**
   * SESSION_TAKEN_OVER_REASON: the tickets' hashes a takeover displaced, each until its session's own absolute end, and
   * each account's one (a later takeover of the account replaces it). In memory only. OPS-A2: a ban's end of a session
   * (`applyBan`) is kept here the same way, with its reason ACCOUNT_BANNED_REASON.
   */
  private readonly displaced = new Map<string, { until: number; accountId: number; reason: SessionEndReason }>();
  private readonly displacedOf = new Map<number, string>();
  /** F4: when `sweepSessions` last ran the remember-token sweep (REMEMBER_SWEEP_EVERY_MS); the start at first. */
  private lastTokenSweep: number;
  /** F4: the last token sweep was refused by the store (logged once, until one runs again). */
  private tokenSweepFailing = false;

  private readonly hasher: PasswordHasher;

  /** FG-28: the next guest's id (GUEST_ID_FIRST, then down; `guestId.ts`) and the number its name draws from. */
  private nextGuestId = GUEST_ID_FIRST;
  private nextGuestNumber = 1;
  /** FG-28: the live guests' names, by `nameKey` (unique while each lives). */
  private readonly guestNames = new Set<string>();
  /** LOAD-TEST READINESS (c): the names (`nameKey`) whose account row is being written on the store's writer thread. */
  private readonly creating = new Set<string>();
  /** NAMES-MIDDLE: the same creates' names by `nameLookalikeKey` (NAME_LOOKALIKE_FOLD_ADAPTATION), so a lookalike's create meets them. */
  private readonly creatingLookalike = new Set<string>();
  /** FG-28: the guest asks per address in its window (GUEST_PER_ADDRESS_PLACEHOLDER), and when they were last pruned. */
  private readonly guestAsks = new Map<string, Attempts>();
  private lastGuestPrune = -Infinity;
  /**
   * LATER 2042: the cleared accounts (`resetPassword`), each with its window's end and `mark` -- the stand-in hash it stored,
   * so a claim sets the password only while that hash is still the account's. In memory ONLY: a restart forgets every entry,
   * and the account then answers every password as a wrong one (fails closed). Dropped at a claim, a new reset (replaced),
   * the window's end on either clock (`claimable`, `sweepSessions`), or an active ban (fold 4: `applyBan`, `claimable`) --
   * the WHOLE entry, so a lift inside the hour opens nothing until staff reset again. R552: `old`, the hash the first reset of the window replaced (`claim`
   * refuses a password matching it); absent when there is none to keep. Never stored, logged or answered.
   */
  private readonly cleared = new Map<number, ClearedEntry>();
  /**
   * LATER 2058 (1): a ban ends a reset but keeps the player's old password excluded for a second reset inside the window.
   * Staff unlink also replaces a password with a stand-in and keeps that exclusion without opening a reset. Only `cleared`
   * permits a claim. These entries live in memory until the next reset or the window's end (`sweepSessions`).
   */
  private readonly resetExclusions = new Map<number, ClearedEntry>();

  constructor(private readonly store: ServiceStore, options: AccountServiceOptions) {
    this.now = options.now ?? Date.now;
    this.mono = options.mono ?? (() => performance.now());
    this.hasher = options.hasher ?? defaultHasher;
    this.onEnd = options.onEnd ?? (() => undefined);
    this.gameOf = options.gameOf ?? (() => null);
    this.entry = options.entry;
    this.remoteHeld = options.remoteHeld ?? (() => false);
    this.remoteLive = options.remoteLive ?? this.remoteHeld;
    this.playing = options.playing ?? (() => null);
    this.touchFlushMs = options.touchFlushMs ?? SESSION_TOUCH_FLUSH_MS;
    this.log = options.log ?? (() => undefined);
    this.links = options.links({ store, now: this.now, log: this.log, accounts: {
      mono: () => this.mono(), hash: (password) => this.hasher.hash(password), signedInAt: (id) => this.signedInAt(id),
      inUse: (id) => this.byAccount.has(id) || this.remoteLive(id), banned: (id) => this.banned(id), refused: (id, at) => this.signInBan(id, at),
      endSession: (id) => this.endSession(id), renewedBy: (id, cookies) => this.renewedBy(id, cookies),
      renewNoMore: (id, at) => { this.renewNoMore(id, at); }, flushSessions: () => { this.flushSessions(); }, loggedOff: (id) => { this.onEnd(id); },
      enforceBan: (id, at, line) => this.enforceBan(id, at, line), unlinked: (id, was) => { this.unlinked(id, was); },
      create: (name, password, address, by) => this.register(name, password, address, by), signIn: (req, by) => this.limitedLogin(req, by),
      handOff: (ticket, name, address, by) => this.handOff(ticket, name, address, by),
    } });
    // NET-DRAIN: the sessions still in force come back; their idle clock starts now (the downtime is not their idleness).
    const now = this.now();
    this.lastFlush = now;
    this.lastTokenSweep = now;
    // PSYNC-2: what is due of linked accounts first, so that the session of one that has just been deleted or unlinked is not here
    // to come back. A store that takes nothing still refuses the start: `loadSessions`.
    this.links.start(now);
    for (const row of store.loadSessions(now)) {
      if (!store.account(row.accountId) || this.byAccount.has(row.accountId)) continue;
      // OPS-A2: a banned account's session (its ban written, the process stopped before `applyBan`'s delete was flushed)
      // is not restored; its row goes with the first flush. Nor is that of an account
      // whose link is past its end and still there (`Links.leaving`): the end would have deleted that row itself. An account
      // with a password keeps it through the unlink, and signs in by it again.
      if (this.signInBan(row.accountId, now) !== null || this.links.leaving(row.accountId, now)) { this.drops.set(row.hash, row.accountId); continue; }
      const s: Session = { accountId: row.accountId, key: row.hash, claimed: false, issued: now, sockets: 0, born: row.created, expires: row.expires, renew: row.renew, proved: row.proved };
      this.byTicket.set(s.key, s);
      this.byAccount.set(s.accountId, s);
    }
  }

  private signInBan(id: number, now: number): Refused | null {
    return this.entry.account(id, now);
  }

  /** Only the current session's batch can still be displayed at sign-in. */
  pendingLoginMessages(accountId: number): readonly number[] {
    return this.byAccount.get(accountId)?.loginMessageIds ?? [];
  }

  /** Browser adaptation. Only a live, issuing ticket may confirm its own batch. No renewal or row selection by the page. */
  ackMessages(ticket: string): boolean {
    const s = this.find(ticket);
    if (!s?.loginMessageIds) return false;
    const now = this.now();
    this.expireTickets(now);
    if (this.find(ticket) !== s) return false;
    if (s.loginMessageIds.length) {
      this.entry.noticesShown(s.accountId, s.loginMessageIds, now);
      s.loginMessageIds = [];
    }
    return true;
  }

  /** Browser adaptation. Recheck CONNECT admission before transferring this login, never
   * take over an account, issue another ticket or change keep-alive for a player already online. */
  onlineHandoff(ticket: string, name: string, address: string): boolean {
    return this.handOff(ticket, name, address, null);
  }

  /** `by`: the identity the ticket was signed in by; null: a password or a remembered sign-in. */
  private handOff(ticket: string, name: string, address: string, by: HandedBy | null): boolean {
    const s = this.find(ticket);
    if (!s || s.handoffIssuer === undefined || s.handoffIssuer !== (by ? by.issuer : null)) return false;
    const now = this.now();
    // what is due of the account's own link first: one that cannot be ended refuses this ticket, and no other player's
    if (by) by.settle(s.accountId, now); else this.links.settle(s.accountId, now);
    this.expireTickets(now);
    if (this.find(ticket) !== s || this.liveHeld(s)) return false;
    const account = this.store.account(s.accountId);
    if (!account || nameKey(account.name) !== nameKey(name)) return false;
    if (by && !by.holds(s.accountId)) return false;
    if (this.signInBan(s.accountId, now) !== null || this.entry.address(address, now) !== null ||
        this.links.elsewhere(s.accountId)) return false;
    delete s.handoffIssuer;
    this.use(s, now);
    return true;
  }

  /** The accounts whose ban is still to be carried out or asked again; the sweep does it. Each with its tries. */
  private readonly bansOwed = new Map<number, { tries: number; why: 'written' | keyof typeof BAN_OWED_LINES; line: string }>();

  /** An account whose ban could not be asked when a host's hello seated it: asked again by each sweep until there is an answer. */
  oweBanCheck(accountId: number): void {
    if (accountId <= 0 || this.bansOwed.has(accountId)) return;
    this.bansOwed.set(accountId, { tries: 1, why: 'hello', line: BAN_OWED_LINES.hello });
    this.log({ level: 'warn', msg: BAN_OWED_LINES.hello, account: accountId });
  }

  /** `applyBan`; what fails is tried again by the sweep and logged without the player's name. */
  private enforceBan(accountId: number, now: number, written?: string): boolean {
    try {
      // A hello's question, once the list answers: no ban, and the account comes off on that one read; a ban, and
      // it is one to enforce, said as one if that fails
      if (written === undefined && this.bansOwed.get(accountId)?.why === 'hello') {
        if (this.signInBan(accountId, now) === null) { this.bansOwed.delete(accountId); return true; }
        this.bansOwed.set(accountId, { tries: 0, why: 'found', line: BAN_OWED_LINES.found });
      }
      this.applyBan(accountId, now);
      this.bansOwed.delete(accountId);
      return true;
    } catch (e) {
      if (written !== undefined) {
        const s = this.byAccount.get(accountId);
        if (s !== undefined && s.guest === undefined) {
          try { this.expire(s); this.displace(s, ACCOUNT_BANNED_REASON); } catch { /* the sweep's retry ends it */ }
        }
      }
      // counted afresh where the reason is a new one, so a ban just written is said at its first failure
      const owed = this.bansOwed.get(accountId);
      const why = written !== undefined ? 'written' : owed?.why ?? 'written', line = written ?? owed?.line ?? '';
      const tries = owed?.why === why ? owed.tries + 1 : 1;
      this.bansOwed.set(accountId, { tries, why, line });
      if (tries === 1 || tries % OWED_SAID_EVERY === 0) {
        this.log({ level: 'warn', msg: line, ...(why === 'written' ? {} : { account: accountId }), error: faultName(e), ...(tries > 1 ? { tries } : {}) });
      }
      return false;
    }
  }

  /**
   * AccountRegistration: a new account with the password's argon2id hash. Does not log in (the console logs in after).
   * `address` is the create limit's key (CREATE_ATTEMPTS_PLACEHOLDER); every create from it counts, whatever its outcome.
   */
  async create(name: string, password: string, address = ''): Promise<CreateResult> {
    return this.register(name, password, address);
  }

  private async register(name: string, password: string, address: string,
    by?: MadeBy): Promise<CreateResult> {
    const key = createLimitKey(address);
    const now = this.now();
    if (this.limited(key, now, CREATE_ATTEMPTS_PLACEHOLDER)) return { status: MEDIUS.RegistrationFailed, limited: true };
    this.fail(key, now);
    // The edition's address rule (`EntryRules.address`).
    if (this.entry.address(address, now) !== null) return { status: MEDIUS.RegistrationFailed, addressBanned: true };
    if (typeof password !== 'string' || !fitsField(password, PASSWORD_WIDTH)) {
      if (by) throw by.unfit();
      return { status: MEDIUS.RegistrationFailed };
    }
    if (typeof name !== 'string' || !fitsField(name, WIDTHS.accountName)) {
      return { status: MEDIUS.RegistrationFailed };
    }
    // NAMES-MIDDLE (ACCOUNT_NAME_CHARACTERS_ADAPTATION): drawable characters only, as the name's own cleaned form.
    const refusal = accountNameRefusal(name);
    if (refusal !== null) return { status: MEDIUS.RegistrationFailed, refused: refusal.kind };
    // FG-28 (OT.R55: "unique while it lives"): a live guest's name is taken, as a stored account's; NAMES-MIDDLE: and a
    // name that looks like either (NAME_LOOKALIKE_FOLD_ADAPTATION).
    if (this.store.accountByName(name) || this.guestNames.has(nameKey(name)) || this.lookalikeHeld(name)) return { status: MEDIUS.AccountAlreadyExists };
    // Lane NAMES (`deletedNames.ts`): a deleted profile's name is held (DELETED_NAME_HOLD_MS_ADAPTATION), and the label a
    // deleted player's seat shows is never a new name (DELETED_PLAYER_LABEL_RESERVED_ADAPTATION): both answered as taken
    if (this.store.nameHeld(name, now) || looksLikeDeletedPlayerLabel(name, nameLookalikeKey)) return { status: MEDIUS.AccountAlreadyExists };
    // D9 (a)'s ceiling in total: counted here, where a create would cost a hash and an account.
    if (this.limited(CREATES_TOTAL_KEY, now, D9_CREATES_TOTAL_PLACEHOLDER)) return { status: MEDIUS.RegistrationFailed, limited: true };
    const total = this.fail(CREATES_TOTAL_KEY, now);
    let hash: string;
    try {
      hash = await this.hasher.hash(password);
    } catch (e) {
      // The hash queue is full: no account was made, so the ceiling's slot goes back; the answer is the limit's (429).
      if (e instanceof HashQueueFull) { this.release(CREATES_TOTAL_KEY, total); return { status: MEDIUS.RegistrationFailed, limited: true }; }
      throw e;
    }
    // FG-28: a guest drawn under this name while the password hashed holds it -- the name stays the guest's. NAMES-MIDDLE:
    // and a lookalike made or being made meanwhile (checked here with no await before the hold below, so two lookalike
    // creates in flight together make one account).
    if (this.guestNames.has(nameKey(name)) || this.lookalikeHeld(name)) { this.release(CREATES_TOTAL_KEY, total); return { status: MEDIUS.AccountAlreadyExists }; }
    // LOAD-TEST READINESS (c) (an unpublished note): the store's synced write on its writer thread, not the rooms' tick's;
    // the name held meanwhile, so no guest is drawn under it while the row is written.
    const held = nameKey(name);
    const look = nameLookalikeKey(name);
    this.creating.add(held);
    this.creatingLookalike.add(look);
    try {
      await (by ? by.write(name, hash) : this.store.createAccountOffThread(name, hash));
    } catch (e) {
      // No account was made, whatever the failure: the ceiling's slot goes back.
      this.release(CREATES_TOTAL_KEY, total);
      // A create of the same name may have landed while this one hashed.
      if (e instanceof StoreError && e.code === 'taken') return { status: MEDIUS.AccountAlreadyExists };
      throw e;
    } finally {
      this.creating.delete(held);
      this.creatingLookalike.delete(look);
    }
    return { status: MEDIUS.Success };
  }

  /**
   * NAMES-MIDDLE (NAME_LOOKALIKE_FOLD_ADAPTATION, `viewer/src/accountName.ts`): a held name -- a stored account's, a live
   * guest's, or one being written -- that `name` looks like. A create-time scan under `nameLookalikeKey`, never stored:
   * the store's `nameKey` and its `accounts.name_key UNIQUE` column are untouched, so no schema step and no migration.
   */
  private lookalikeHeld(name: string): boolean {
    const look = nameLookalikeKey(name);
    if (this.creatingLookalike.has(look)) return true;
    for (const g of this.guestNames) if (nameLookalikeKey(g) === look) return true;
    return this.store.anyAccountName((held) => nameLookalikeKey(held) === look);
  }

  /**
   * AccountLogin by password or, for a saved persona, by its remember cookie. The secret is checked before whether
   * the account is logged in, so AccountLoggedIn tells nothing to someone without it (our Horizon checks it first,
   * MAS.cs:590-605; Sony's order is unobservable).
   */
  async login(req: LoginRequest): Promise<LoginResult> {
    return this.limitedLogin(req);
  }

  /** R3278: an old-name remember cookie (`oldRememberCookieName`), whatever account it names. */
  private static readonly OLD_REMEMBER_COOKIE = /^s2u_remember_[1-9]\d{0,15}$/;
  /** R3278: a hash's length that no chain holds (a sha256 is hex): looked up where a name carries no cookie. */
  private static readonly NO_TOKEN = '-'.repeat(64);

  /**
   * R3278: the sha256 of every remember cookie a request presents, under either name, whatever account each names. A
   * sign-in hashes them all and looks the named account's two names up in its own chains every time (a value no chain
   * holds where a name carries none), so its work, like its answer, does not depend on which ids the names carry.
   */
  private rememberHashes(cookies: Readonly<Record<string, string>> | undefined): Map<string, string> {
    const out = new Map<string, string>();
    for (const [name, value] of Object.entries(cookies ?? {})) {
      if (REMEMBER_COOKIE.test(name) || AccountService.OLD_REMEMBER_COOKIE.test(name)) out.set(name, sha256(value));
    }
    return out;
  }

  private async limitedLogin(req: LoginRequest, by?: VouchedBy): Promise<LoginResult> {
    const now = this.now();
    const keys = loginLimitKeys(req.name, req.address);
    const hashes = this.rememberHashes(req.cookies);
    // A key is refused at the limit's failures in its window, or while the limit's worth of its logins are still in
    // flight: the window's end or a success forgets the count, never the logins still waiting for a hash. LATER 381: a
    // login by a remember cookie of a live chain of the named account is not refused (it is still counted); any other
    // request without a password -- no cookie, a stale one, a name that is no account's -- meets the limit as before,
    // so none can mint keys past it (the fix's review, F1).
    const byCookie = typeof req.password !== 'string' && this.liveCookie(req, now, hashes);
    if (!byCookie && keys.some((k) => this.limited(k, now) || (this.inFlight.get(k) ?? 0) >= LOGIN_ATTEMPTS_PLACEHOLDER)) {
      return { status: MEDIUS.LoginFailed, cookie: null, limited: true };
    }
    for (const k of keys) this.inFlight.set(k, (this.inFlight.get(k) ?? 0) + 1);
    try {
      return await this.loginCounted(req, now, keys, hashes, by);
    } finally {
      for (const k of keys) {
        const n = this.inFlight.get(k)! - 1;
        if (n > 0) this.inFlight.set(k, n);
        else this.inFlight.delete(k);
      }
    }
  }

  /**
   * LATER 381: whether a request presents the live token of a chain of the named account, or one rotated out of it
   * within its grace -- a lookup and a sha256, nothing that waits. Expiry is `loginCounted`'s to judge.
   */
  private liveCookie(req: LoginRequest, now: number, hashes: Map<string, string>): boolean {
    // No remember cookie at all: no lookup (the re-check's F5 -- a request at its limit costs nothing).
    if (!presentsRememberCookie(req.cookies)) return false;
    const account = typeof req.name === 'string' ? this.store.accountByName(req.name) : null;
    if (!account) return false;
    // R3278: looked up whether or not a cookie of this account's name came (`rememberHashes`).
    const name = rememberCookieName(account.id);
    const value = req.cookies?.[name];
    const hash = value ? hashes.get(name) ?? sha256(value) : AccountService.NO_TOKEN;
    const found = chainOf(account.tokens, hash);
    return found !== undefined && (sameText(found.hash, hash) || inGrace(found, hash, now));
  }

  private async loginCounted(req: LoginRequest, now: number, keys: string[], hashes: Map<string, string>, by?: VouchedBy): Promise<LoginResult> {
    this.pruneRotations(now);
    // The attempt is counted against both keys now, before any await, as create counts before its hash: a parallel
    // burst sees every earlier request's slot, so no more than the limit per key ever reach (or queue for) a hash. A
    // failure keeps its slot; a login whose secret is right gives its slots back (the rule: a success never counted).
    const typed = nameKey(String(req.name));
    const slots = keys.map((k) => this.fail(k, now, typed));
    const tallies = slots.map((s) => s.names!.get(typed)!);
    const fail = (status: number, cookie: CookieChange | null = null): LoginResult => ({ status, cookie });
    const release = (): void => keys.forEach((k, i) => this.release(k, slots[i]!, typed, tallies[i]!));

    const account = typeof req.name === 'string' ? this.store.accountByName(req.name) : null;
    // LATER 2232 F3: the lookalike fold.
    if (!account) { release(); return fail(MEDIUS.AccountNotFound); }
    const cookieName = rememberCookieName(account.id);
    const clear: CookieChange = { name: cookieName, value: null };
    // ROLLING-SIGN-IN: a password without SAVE PASSWORD, its cookies sent for the renewal's alone: the remember one is not read
    const unread = req.rolling === true && !req.savePassword && typeof req.password === 'string';
    const presented = unread ? undefined : req.cookies?.[cookieName];
    const presentedHash = presented ? hashes.get(cookieName) ?? sha256(presented) : null;
    // SVC-03a: the chain the presented token belongs to -- as its live token, or rotated out of it. R3278: both of this
    // account's names are looked up in its own chains every time, a value no chain holds where a name carries none, so
    // no request's work depends on which ids its names carry; and a clear (which names the id) answers only a value that
    // is a token of one of those chains, so a request with junk under many names learns no id.
    const found = chainOf(account.tokens, presentedHash ?? AccountService.NO_TOKEN);
    const oldName = oldRememberCookieName(account.id);
    const oldValue = req.cookies?.[oldName];
    const oldFound = chainOf(account.tokens, oldValue !== undefined ? hashes.get(oldName) ?? sha256(oldValue) : AccountService.NO_TOKEN);
    // R3224 (the owner's cost of R3216 kept to "signed out once"): a remember sign-in that presents no cookie of the name
    // read is refused -978: the client asks for the password. An old-name cookie whose value is a token of this account's chains (a browser
    // remembered before R3216) is proof of that chain: its chain dropped and the old cookie cleared.
    if (!by && typeof req.password !== 'string' && !presented) {
      if (oldFound !== undefined) {
        release();
        this.dropChain(oldFound);
        return { status: MEDIUS.InvalidPassword, cookie: null, oldCookie: oldName };
      }
      if (!presentsRememberCookie(req.cookies)) release();
      return { status: MEDIUS.InvalidPassword, cookie: null };
    }
    const live = found !== undefined && sameText(found.hash, presentedHash!);
    const graced = found !== undefined && !live && inGrace(found, presentedHash!, now);
    // The theft signal: a token rotated out of its chain and presented after its grace drops the whole chain, whichever
    // secret comes with it (the rotating persistent-login practice's reuse detection; W18.R9).
    const reused = found !== undefined && !live && !graced;
    if (found && reused) this.dropChain(found);
    const owned = reused ? undefined : found;

    let byToken = false;
    /** LATER 2042: when this sign-in set a cleared account's password (`claim`), its time; else null. */
    let setAt: number | null = null;
    if (by?.instead) {
      // asked again of this particular account, beside its session
      if (!by.instead(account.id)) return fail(MEDIUS.InvalidPassword);
    } else if (typeof req.password === 'string') {
      if (!fitsField(req.password, PASSWORD_WIDTH)) return fail(MEDIUS.InvalidPassword, reused ? clear : null);
      let right: boolean;
      try {
        // LATER 2042: a cleared account in its window and not banned (`claimable`: the ban read before anything is set) takes
        // the typed password as its own (`claim`); any other -- past the window, banned, a claim another login won -- is
        // checked as any login is, against the hash the account holds, which no one knows: the ordinary wrong password.
        // The attempt limits ran first (`login`), and this attempt holds its slots as any other does.
        // R552: the old password (`claim`'s OLD_PASSWORD) is refused here with no further check: the ordinary wrong password.
        // Linking must prove the real password. It can never claim a staff reset window.
        const entry = by ? undefined : this.claimable(account.id, now);
        const claimed = entry === undefined ? null : await this.claim(account.id, account.name, entry, req.password, req.address);
        // A refused claim: the slots go back.
        if (claimed !== null && typeof claimed === 'object') {
          release();
          return { status: ACCOUNT_BANNED_STATUS_ADAPTATION, cookie: null, ban: { until: claimed.until } };
        }
        setAt = typeof claimed === 'number' ? claimed : null;
        right = setAt !== null || (claimed !== OLD_PASSWORD && await this.verifyStill(account.id, req.password, entry === undefined ? account.passwordHash : null));
      } catch (e) {
        // The hash queue is full: a refusal for load, not a guess -- the slots go back, the answer is the limit's (429).
        if (!(e instanceof HashQueueFull)) throw e;
        release();
        return { status: MEDIUS.LoginFailed, cookie: reused ? clear : null, limited: true };
      }
      if (!right) return fail(MEDIUS.InvalidPassword, reused ? clear : null);
    } else if (owned) {
      // SVC-03a: past the chain's absolute cap, or idle past the rolling window: refused, dropped, the cookie cleared.
      if (now - owned.chainBorn >= REMEMBER_CHAIN_MAX_MS_OWNER || owned.lastUsed < now - REMEMBER_TOKEN_IDLE_MS_OWNER) {
        this.dropChain(owned);
        return fail(MEDIUS.InvalidPassword, clear);
      }
      byToken = true;
    } else {
      // R3278: cleared only for a token of this account's chains (here a rotated-out one, its chain dropped): junk under
      // this name is refused with no clear, as no cookie is, so the answer names no id.
      return fail(MEDIUS.InvalidPassword, reused ? clear : null);
    }

    // The secret was right: the slots go back. AccountLoggedIn counts nothing; a success also resets the name's count
    // (the address keeps the failures it had, from this name or any other).
    release();
    // OPS-A2: asked here, after the secret and never before it, so a wrong password's path makes no read an unbanned
    // account's does not. A banned account is refused ACCOUNT_BANNED_STATUS_ADAPTATION -- its slots given back as any right
    // secret's, no session taken over or made, every remember chain retired (`retireChains`, the chain mechanism a sign-out
    // uses) and the presented cookie cleared, so no page signs back in by itself.
    const checkedAt = by ? this.now() : now;
    if (!by?.ends && this.signInsOver(account.id, checkedAt)) return { status: MEDIUS.LoginFailed, cookie: null, limited: true, waitS: this.signInsWaitS(account.id, checkedAt) };
    const ban = this.signInBan(account.id, checkedAt);
    if (ban !== null) {
      this.retireChains(account.id);
      return { status: ACCOUNT_BANNED_STATUS_ADAPTATION, cookie: presented ? clear : null, ban };
    }
    // The edition's address rule (`EntryRules.address`).
    const held = this.entry.address(req.address, checkedAt);
    if (held !== null) return { status: ACCOUNT_BANNED_STATUS_ADAPTATION, cookie: null, ban: { until: held.until } };
    // Past the secret and both bans the edition is told of the sign-in.
    // A password check can yield. Test the current owner and the live session table together here, with no await
    // between this test and issuing a ticket. This also covers the classic and remembered sign-in paths.
    this.expireTickets(checkedAt);
    if (by?.ends) {
      by.ends(account.id, account.passwordHash, checkedAt);
      return { status: MEDIUS.Success, cookie: null };
    }
    if (this.links.elsewhere(account.id)) return fail(MEDIUS.AccountLoggedIn);
    // ROLLING-SIGN-IN: before anything is taken over or made, and nothing waits from here to the ticket
    const vouchedAt = by?.instead ? by.proved?.() : undefined;
    this.entry.signedIn(account.id, req.address, now);
    // SESSION_TAKEOVER_ADAPTATION: a session no socket holds -- claimed or not -- is ended here, told as an expiry is.
    const stale = this.byAccount.get(account.id);
    let tookOver = false;
    // PARKED_SEAT_NOT_HOLDING_ADAPTATION: a parked seat (no connection behind it) does not hold it.
    if (stale !== undefined && !this.liveHeld(stale)) {
      this.expire(stale, true);
      tookOver = true;
      // SESSION_TAKEN_OVER_REASON: its ticket's next request is told why; the account's earlier displaced ticket forgotten.
      this.displace(stale, SESSION_TAKEN_OVER_REASON);
    }
    if (this.byAccount.has(account.id)) {
      // F1 of SVC-03a's review: the retry of a rotation whose reply was lost meets that reply's session, still open (a
      // socket holding it; else taken over above); it is answered with the newest token so the browser leaves the grace
      // holding it. A reuse here (a password login
      // shown a rotated-out token) has dropped its chain: its cookie is cleared.
      const newest = graced ? this.rotatedTo.get(presentedHash!)?.token : undefined;
      const cookie: CookieChange | null = newest !== undefined ? { name: cookieName, value: newest } : reused ? clear : null;
      return { status: MEDIUS.AccountLoggedIn, cookie };
    }
    for (const k of keys.slice(1)) this.attempts.delete(k);

    let cookie: CookieChange | null = null;
    if (req.savePassword) {
      if (byToken && owned && live && now - owned.created >= REMEMBER_ROTATE_AFTER_MS_OWNER) {
        // SVC-03a: rotated -- a fresh token of the same chain; the old one answered with it for the grace.
        const token = randomBytes(REMEMBER_TOKEN_BYTES).toString('base64url');
        this.store.rotateRememberToken(owned.hash, sha256(token));
        this.rotatedTo.set(owned.hash, { token, until: now + REMEMBER_ROTATE_GRACE_MS_OWNER });
        cookie = { name: cookieName, value: token };
      } else if (byToken && owned) {
        // The idle window rolls; the cookie is re-sent (its Max-Age with it): the token itself, or in the grace the
        // chain's newest when this process rotated it (else the cookie is left as the rotation set it).
        if (now - owned.lastUsed >= REMEMBER_TOUCH_EVERY_MS) this.store.touchRememberToken(owned.hash);
        const answer = live ? presented! : this.rotatedTo.get(presentedHash!)?.token;
        cookie = answer === undefined ? null : { name: cookieName, value: answer };
      } else {
        // A password login begins a new chain; the chain it was shown, if any, goes.
        if (owned) this.dropChain(owned);
        const token = randomBytes(REMEMBER_TOKEN_BYTES).toString('base64url');
        this.store.addRememberToken(account.id, sha256(token));
        cookie = { name: cookieName, value: token };
      }
    } else if (presented) {
      if (owned) this.dropChain(owned);
      cookie = clear;
    }

    const ticket = randomBytes(32).toString('base64url');
    // ROLLING-SIGN-IN: a remembered sign-in proved nothing anew -- its chain's first password did; nor one vouched for
    const proved = byToken && owned ? owned.chainBorn : Math.min(now, vouchedAt ?? now);
    const renewal = req.rolling === true ? randomBytes(RENEW_TOKEN_BYTES).toString('base64url') : null;
    const session: Session = {
      accountId: account.id, key: sha256(ticket), claimed: false, issued: now, sockets: 0, born: now,
      expires: now + SESSION_ABSOLUTE_LIFETIME_MS, renew: renewal === null ? null : sha256(renewal), proved,
    };
    session.handoffIssuer = by?.instead ? by.issuer : null;
    // NET-DRAIN: the session's row (only its hash) goes with the next sweep's batch, within a second (and at the stop).
    this.puts.set(session.key, { hash: session.key, accountId: account.id, created: now, lastUsed: now, expires: session.expires, renew: session.renew, proved });
    this.byTicket.set(session.key, session);
    this.byAccount.set(account.id, session);
    // Bind only the moderation rows to this ticket. The password notice below is synthetic.
    const notices = this.entry.signInNotices(account.id, now, req.deferMessages === true);
    if (req.deferMessages === true) session.loginMessageIds = notices.map(m => m.id);
    const messages: (PlayerNotice | PasswordSetShown)[] = [...notices];
    // LATER 2042: told once, at the sign-in that set it (`PasswordSetShown`)
    if (setAt !== null) messages.push({ id: setAt, kind: 'password', at: setAt, until: null });
    return { status: MEDIUS.Success, ticket, cookie, ...(renewal === null ? {} : { renewal: { name: renewCookieName(account.id), value: renewal } }), ...(tookOver ? { tookOver: true as const } : {}), ...(messages.length > 0 ? { messages } : {}) };
  }

  /**
   * LATER 2042: the cleared entry a password sign-in may claim at `now` -- listed, inside its window on both clocks
   * (`windowOpen`; the monotonic one read here), its stand-in hash still the account's, and the account NOT actively banned
   * (read here, before anything is set). An entry past its window, whose hash another write replaced, or whose account is
   * banned (fold 4: the whole entry, as `applyBan` drops it -- a lift then opens nothing) is dropped. Undefined: no claim --
   * the sign-in is checked as any other.
   */
  private claimable(accountId: number, now: number): ClearedEntry | undefined {
    const entry = this.cleared.get(accountId);
    if (entry === undefined) return undefined;
    const open = windowOpen(entry, now, this.mono()), marked = this.store.account(accountId)?.passwordHash === entry.mark;
    if (!open || !marked || this.signInBan(accountId, now) !== null) {
      if (this.cleared.get(accountId) === entry) {
        this.cleared.delete(accountId);
        if (open && marked) this.setAside(accountId, entry);           // dropped for the ban alone (LATER 2058 (1))
      }
      return undefined;
    }
    return entry;
  }

  /** LATER 2058 (1): keep the old password excluded when a ban closes the reset early. */
  private setAside(accountId: number, entry: ClearedEntry): void {
    if (entry.old !== undefined) this.resetExclusions.set(accountId, entry);
  }

  /**
   * LATER 2042: a claim -- R552: the typed password first verified against the entry's `old` hash (the verify waits; a match
   * answers OLD_PASSWORD and nothing is hashed or set), then hashed (the hash waits), then, with no wait between: the SAME
   * entry re-read as still claimable on a fresh clock (still listed, in its window, its hash the account's, not banned), dropped,
   * and the new hash stored (`setPasswordHash`, which drops every remember chain). The re-read runs after both waits. Of two
   * claims at once only the first to finish passes it; the other is null and is checked against the new hash as a wrong
   * password. The edition told once (`EntryRules.passwordSet`), by the account's name -- never the password or a hash. Answers
   * the time it was set, null, or OLD_PASSWORD. The edition's address rule
   * (`EntryRules.address`) is asked too, and its refusal is answered.
   */
  private async claim(accountId: number, name: string, entry: ClearedEntry, password: string, address: string): Promise<number | null | typeof OLD_PASSWORD | Refused> {
    if (entry.old !== undefined && await this.hasher.verify(password, entry.old)) return OLD_PASSWORD;
    const before = this.entry.address(address, this.now());
    if (before !== null) return before;
    const hash = await this.hasher.hash(password);
    const at = this.now();
    if (this.claimable(accountId, at) !== entry) return null;
    const held = this.entry.address(address, at);
    if (held !== null) return held;
    this.store.setPasswordHash(accountId, hash);
    this.cleared.delete(accountId);
    try {
      this.entry.passwordSet(name, at);
    } catch (e) {
      this.log({ level: 'warn', msg: 'password set not audited', account: accountId, error: e instanceof StoreError ? e.code : e instanceof Error ? e.constructor.name : typeof e });
    }
    this.log({ level: 'info', msg: 'password set', account: accountId });
    return at;
  }

  /**
   * LATER 2042, the design's ALSO FIX: a password checked against `seen` (absent: the hash the account holds now), then the
   * account RE-READ after the wait -- refused if its hash changed meanwhile, so a sign-in with the old password already in
   * flight when staff reset the account never gets in.
   */
  private async verifyStill(accountId: number, password: string, seen: string | null): Promise<boolean> {
    const hash = seen ?? this.store.account(accountId)?.passwordHash;
    if (hash === undefined) return false;
    const right = await this.hasher.verify(password, hash);
    return right && this.store.account(accountId)?.passwordHash === hash;
  }

  /**
   * The socket claims a login's ticket, once, within SESSION_SILENT_MS_READING of its last use (NU-16b; SOCKET_TICKET_MS
   * before): the account's id, or null.
   */
  claimTicket(ticket: string): number | null {
    this.expireTickets(this.now());
    const s = this.find(ticket);
    if (!s || s.claimed) return null;
    s.claimed = true;
    return s.accountId;
  }

  /**
   * FG-28 (OT.R55): a guest for a forge lobby -- the forge's routes' call, and no other's (clause 1: no route of the
   * accounts, the lobby or the hello offers one). A temporary account: the name `Guest-<n>`, drawn on from the last
   * number past every live guest's name and every stored account's (case folded, as the store keys names); a negative
   * id (`guestId.ts`); a ticket of a login's shape (32 random bytes, kept as its SHA-256), which `claimTicket`, `attach`,
   * `isLive` and `sessionOf(ticket, { guests: true })` take as any session's. Held in memory only: no account row, no
   * session row (NET-DRAIN's batch never holds it), so a restart drops every guest. Its end: `endGuest`; its idle bound
   * (OT.R55: "with an idle bound") -- no socket holding it for SOCKET_TICKET_MS from its make or its last socket's close
   * (FG-28b: its forge bearer requests are no use, so they never stretch it), claimed or not (the
   * forge's seat attaches it at the hello and detaches it at the close, `mapSeat`; nothing claims it); and the session's
   * absolute lifetime -- each tells `onEnd` its id, as an account's end does. `address` is the per-address limit's key
   * (GUEST_PER_ADDRESS_PLACEHOLDER in GUEST_WINDOW_MS_PLACEHOLDER): every ask counts, whatever its outcome. At most
   * GUEST_LIVE_TOTAL_PLACEHOLDER guests live at once (`full`). While a guest lives no account is registered under its
   * name (`create` answers AccountAlreadyExists, OT.R55's "unique while it lives"); once it ends, the name is free.
   */
  guest(address: string): GuestAnswer {
    const now = this.now();
    if (now - this.lastGuestPrune > GUEST_WINDOW_MS_PLACEHOLDER) {
      for (const [k, a] of this.guestAsks) if (now - a.since > GUEST_WINDOW_MS_PLACEHOLDER) this.guestAsks.delete(k);
      this.lastGuestPrune = now;
    }
    const key = limitAddressKey(String(address));
    let asks = this.guestAsks.get(key);
    if (asks && now - asks.since > GUEST_WINDOW_MS_PLACEHOLDER) { this.guestAsks.delete(key); asks = undefined; }
    if ((asks?.failures ?? 0) >= GUEST_PER_ADDRESS_PLACEHOLDER) return { ok: false, refused: 'limited' };
    if (asks) asks.failures++;
    else this.guestAsks.set(key, { failures: 1, since: now });
    this.expireTickets(now);
    if (this.guestNames.size >= GUEST_LIVE_TOTAL_PLACEHOLDER) return { ok: false, refused: 'full' };
    let name: string | null = null;
    for (let i = 0; i < GUEST_NAME_TRIES && name === null; i++) {
      const drawn = `${GUEST_NAME_PREFIX}${this.nextGuestNumber++}`;
      // lane NAMES: nor a deleted profile's name while it is held (DELETED_NAME_HOLD_MS_ADAPTATION)
      if (!this.guestNames.has(nameKey(drawn)) && !this.creating.has(nameKey(drawn)) && !this.store.accountByName(drawn) && !this.store.nameHeld(drawn, now)) name = drawn;
    }
    if (name === null) return { ok: false, refused: 'names' };
    const ticket = randomBytes(32).toString('base64url');
    const session: Session = {
      accountId: this.nextGuestId--, key: sha256(ticket), claimed: false, issued: now, sockets: 0, born: now,
      expires: now + SESSION_ABSOLUTE_LIFETIME_MS, guest: name, renew: null, proved: now,
    };
    this.byTicket.set(session.key, session);
    this.byAccount.set(session.accountId, session);
    this.guestNames.add(nameKey(name));
    return { ok: true, ticket, accountId: session.accountId, name };
  }

  /**
   * FG-28 (OT.R55): the forge's end of its guest -- its seat left, or its lobby closed. The guest's session ends at once
   * (its ticket dead for every call after), `onEnd` told its id (the bridge frees its seat, the room service logs it
   * off). True when the ticket named a live guest; an account's ticket is never ended here (false: the forge never logs
   * an account out), nor a dead one.
   */
  endGuest(ticket: string): boolean {
    const s = this.find(ticket);
    if (!s || s.guest === undefined) return false;
    this.end(s);
    return true;
  }

  /**
   * Logoff: the session ends, and `onEnd` is told (SVC-07a: the room service's `logoff`). The remember token stays:
   * SAVE PASSWORD outlives it. A match socket's close does not log out (it leaves a game, not SOCOM II ONLINE): it
   * `detach`es.
   */
  logout(ticket: string): boolean {
    // FG-28 (OT.R55 clause 1): a guest's ticket is no session here -- LOGIN never accepts a guest; its end is `endGuest`.
    const s = this.find(ticket);
    if (!s || s.guest !== undefined) return false;
    // NET-DRAIN: a row already written is deleted now (a refused delete keeps the session live: the logoff answers 500);
    // one still waiting for the sweep is never written.
    if (!this.puts.delete(s.key)) { this.store.dropSessions([s.key]); this.drops.delete(s.key); }
    this.end(s);
    return true;
  }

  /**
   * SVC-03a (W18.R9): the sign-out of `/account/logout`. Without `forget` it is the logoff above: it needs a live
   * ticket, and the remember token stays (the original's logoff kept SAVE PASSWORD, research 132 §5). With `forget`
   * (F3 of the review) the browser's remember cookies (`cookies`, the request's) are forgotten whether the ticket is
   * live or not: holding a token is the authority to revoke it. With a live ticket, its account's cookie is always
   * cleared and the chain it names dropped (by its live token or one rotated out of it); with a dead one, every
   * remember cookie the request carries is (the account read from the cookie's name, the chain from the token's hash;
   * a token that is not that account's drops nothing). The ticket's session ends as the logoff ends it; `ok` says
   * whether it was live. A browser adaptation, no original: the console had no "forget this device".
   */
  signOut(ticket: string, forget: boolean, cookies: Readonly<Record<string, string>> = {}): SignOutResult {
    // FG-28 (OT.R55 clause 1): a guest's ticket is answered as a dead one -- `/account/*` never accepts a guest.
    const found = this.find(ticket);
    const s = found?.guest === undefined ? found : undefined;
    const forgotten: CookieChange[] = [];
    if (forget) {
      const names = s ? [rememberCookieName(s.accountId)] : Object.keys(cookies).filter((n) => REMEMBER_COOKIE.test(n));
      for (const name of names) {
        const presented = cookies[name];
        const account = this.store.account(Number(REMEMBER_COOKIE.exec(name)![1]));
        const chain = presented && account ? chainOf(account.tokens, sha256(presented)) : undefined;
        if (chain) this.dropChain(chain);
        forgotten.push({ name, value: null });
      }
    }
    if (!s) return { ok: false, cookies: forgotten };
    this.logout(ticket);
    return { ok: true, cookies: forgotten };
  }

  /**
   * LATER 2355 (the main controller's R3266; a browser adaptation, no original -- the console had no launcher and no
   * remember cookie): `POST /account/forget` `{ name }`, the launcher's profile delete forgetting THAT profile's remembered
   * sign-in on the browser that asks. The account is the name's (`accountByName`, the login's own lookup); only the cookie
   * of that account's name is read (`rememberCookieName`; a name sent twice is read as neither, R3216), and the chain its
   * token belongs to -- by its live token or one rotated out of it, looked up in THAT account's chains only (`chainOf`) --
   * is dropped. Holding the token is the authority to revoke it, as `signOut`'s forget rules (research 132 §8.3): no ticket
   * is read, no session ends, nothing is rotated, rolled or told, so another browser's chain (its own token) and anybody's
   * session are out of its reach. **The answer clears that one cookie only when its token was that account's** (F4 of
   * R3275): a clear names the cookie, and the cookie's name the account's id, so a clear sent for any name -- or for any
   * cookie NAME presented with junk -- would tell a program that typed a name its account's id. The holder of a real
   * token knows the name already. Every other request is answered alike, a name known or not: no clear, nothing dropped.
   * **The work is alike too** (F4's timing half, R3275; R3278's rule, as the sign-in's): every remember cookie the request
   * presents, of either name and any id, is hashed (`rememberHashes`), and the named account's chains are looked up every
   * time -- by its own cookie's hash, or by `NO_TOKEN` (a value no chain holds) when none of its name came -- so the work
   * does not depend on whether the typed name's id is among the cookie names. What still differs is whether the name is an
   * account's (a name of no account has no chains to look up), public already as the sign-in's (an unpublished note). A
   * cookie whose token no longer matches (its chain already gone) is left to its Max-Age: it signs nothing in and lists
   * nothing. `dropped` is for the log line only. `work`, for the tests only: the length of each value hashed and each
   * lookup of the account's chains are added to it.
   */
  forgetRemembered(name: string, cookies: Readonly<Record<string, string>>, work?: { hashed: number[]; lookups: number }): ForgetResult {
    const hashes = this.rememberHashes(cookies);
    if (work) for (const n of hashes.keys()) work.hashed.push(cookies[n]!.length);
    const account = this.store.accountByName(name);
    const cookieName = account ? rememberCookieName(account.id) : null;
    const presented = cookieName === null ? undefined : cookies[cookieName];
    const hash = presented !== undefined ? hashes.get(cookieName!) ?? sha256(presented) : AccountService.NO_TOKEN;
    if (account && work) work.lookups++;
    const found = account ? chainOf(account.tokens, hash) : undefined;
    const chain = presented ? found : undefined;
    if (chain) this.dropChain(chain);
    return { cookie: chain && cookieName ? { name: cookieName, value: null } : null, dropped: chain !== undefined };
  }

  /**
   * LANE-D D4 (v0.4.41, the owner's ruling "Profiles saved in this browser"; product track, a browser adaptation -- nothing
   * the game does changes): the profiles a browser holds beside the signed-in account `accountId`, for `GET
   * /account/replays` (`replay/http.ts`). The store has no account that owns several profiles -- each profile is its own
   * account -- so the only link is the remember cookies the request presents (`rememberCookieName`, parsed by
   * `accountHttp.ts`' `parseCookies`; a name sent twice is read as neither, R3216). The answer: that account first,
   * then, ascending by id, every account whose cookie
   * carries the LIVE token of one of THAT account's own chains (`chainOf` over its own tokens, as a sign-in by the cookie
   * looks it up, `loginCounted`), unexpired and of an account not banned now, each named as the store names it. A cookie
   * adds nothing when its name is of another form or names no stored account; when it carries garbage or another account's
   * token (a token is looked up in the named account's chains only, so a mismatched cookie never finds one); when its
   * token is rotated out of its chain; when its chain is idle past REMEMBER_TOKEN_IDLE_MS_OWNER or past its
   * REMEMBER_CHAIN_MAX_MS_OWNER cap; or when its account is actively banned. **Not the quick sign-in's test**, and kept
   * apart on purpose. **Read-only**: nothing is rotated, touched
   * (`last_used`), dropped or set; holding a cookie adds a profile to a listing and signs nothing in. **Bounds**: the
   * cookies are checked in id order, at most REMEMBERED_COOKIES_EXAMINED_MAX_ADAPTATION of them (the rest never read), and
   * the adding stops at REMEMBERED_PROFILES_MAX_ADAPTATION valid profiles -- a refused cookie takes no place. An account no
   * longer stored: none at all.
   */
  rememberedProfiles(accountId: number, cookies: Readonly<Record<string, string>>): { id: number; name: string }[] {
    const own = this.store.account(accountId);
    if (!own) return [];
    const now = this.now();
    const named = new Set<number>();
    for (const name of Object.keys(cookies)) {
      const m = REMEMBER_COOKIE.exec(name);
      const id = m ? Number(m[1]) : NaN;
      if (Number.isSafeInteger(id) && id !== own.id) named.add(id);
    }
    const out = [{ id: own.id, name: own.name }];
    for (const id of [...named].sort((a, b) => a - b).slice(0, REMEMBERED_COOKIES_EXAMINED_MAX_ADAPTATION)) {
      if (out.length > REMEMBERED_PROFILES_MAX_ADAPTATION) break;          // the signed-in one and the cap's valid ones
      const presented = cookies[rememberCookieName(id)];
      const account = presented ? this.store.account(id) : null;
      if (!account) continue;
      const hash = sha256(presented!);
      const found = chainOf(account.tokens, hash);
      if (found === undefined || !sameText(found.hash, hash)) continue;      // garbage, another's token, a rotated-out one
      if (now - found.chainBorn >= REMEMBER_CHAIN_MAX_MS_OWNER || found.lastUsed < now - REMEMBER_TOKEN_IDLE_MS_OWNER) continue;
      if (this.signInBan(account.id, now) !== null) continue;
      out.push({ id: account.id, name: account.name });
    }
    return out;
  }

  /**
   * ROLLING-SIGN-IN part C: the accounts a browser is signed in to by its cookies alone, ascending by
   * id -- each whose remember cookie carries the live token of one of that account's own chains, unexpired (as
   * `rememberedProfiles` reads one: no token in its grace), or whose renewal cookie is its live session's. None of an
   * account banned now or past its removal's time. **Read-only**: nothing is renewed, rotated, touched, dropped or set. At
   * most REMEMBERED_COOKIES_EXAMINED_MAX_ADAPTATION accounts are looked at, in id order.
   */
  browserAccounts(cookies: Readonly<Record<string, string>>): { id: number; name: string }[] {
    const now = this.now();
    const named = new Set<number>();
    for (const name of Object.keys(cookies)) {
      const id = Number((REMEMBER_COOKIE.exec(name) ?? RENEW_COOKIE.exec(name))?.[1]);
      if (Number.isSafeInteger(id)) named.add(id);
    }
    const out: { id: number; name: string }[] = [];
    for (const id of [...named].sort((a, b) => a - b).slice(0, REMEMBERED_COOKIES_EXAMINED_MAX_ADAPTATION)) {
      const account = this.store.account(id);
      if (!account || this.signInBan(id, now) !== null || this.links.leaving(id, now)) continue;
      const remember = cookies[rememberCookieName(id)], renewal = cookies[renewCookieName(id)], live = this.byAccount.get(id);
      const chain = remember === undefined ? undefined : this.liveChain(id, cookies, now);
      const remembered = chain !== undefined && sameText(chain.hash, sha256(remember!));
      const held = renewal !== undefined && live !== undefined && live.renew !== null && now <= live.expires && sameText(live.renew, sha256(renewal));
      if (remembered || held) out.push({ id, name: account.name });
    }
    return out;
  }

  /**
   * SVC-03a: a chain dropped by its id (`chain`, stable across rotations) -- its token row as the store holds it now,
   * the rotated-out hashes with it, and every grace answer for them. `chain` may be a copy read before the password's
   * hash was awaited: another request may have rotated the chain meanwhile (N1 of the review: the copy's live hash is
   * then rotated out, and the chain still goes whole) or dropped it already (F5: idle, cap or reuse; then no token
   * carries the id and there is nothing to do).
   */
  private dropChain(chain: RememberToken): void {
    const dropped = this.store.dropRememberChain(chain.chain);
    for (const h of [chain.hash, ...chain.retired, ...(dropped?.retired ?? [])]) this.rotatedTo.delete(h);
  }

  /** The times of each account's right sign-ins inside the window (`SIGN_INS_MOST_ADAPTATION`), in memory only. */
  private readonly signIns = new Map<number, number[]>();
  /** One more right sign-in of the account: counted, unless the window has its most already. */
  private signInsOver(id: number, now: number): boolean {
    const times = (this.signIns.get(id) ?? []).filter((t) => now - t < SIGN_INS_WINDOW_MS_ADAPTATION);
    if (times.length >= SIGN_INS_MOST_ADAPTATION) return true;
    this.signIns.set(id, [...times, now]);
    return false;
  }

  /** After `signInsOver`: how long until the account may sign in once more, in whole seconds. */
  private signInsWaitS(id: number, now: number): number {
    const oldest = (this.signIns.get(id) ?? []).find((t) => now - t < SIGN_INS_WINDOW_MS_ADAPTATION) ?? now;
    return waitS(oldest + SIGN_INS_WINDOW_MS_ADAPTATION - now);
  }

  /** SVC-03a: forgets the grace answers whose grace has ended. */
  private pruneRotations(now: number): void {
    for (const [h, r] of this.rotatedTo) if (r.until <= now) this.rotatedTo.delete(h);
  }

  /**
   * ROLLING-SIGN-IN (OT.R288): the live session `ticket` names lasts SESSION_ABSOLUTE_LIFETIME_MS from now, for a page that
   * also shows this browser's cookie -- the session's own (`renewCookieName`) or a live remember cookie of the account, for
   * which it is given its own again. Never the ticket alone. Refused, the session left as it was: no such cookie, a ban on
   * the account or `address` (`entry`), a link at its end (`links`), or a secret last given SIGN_IN_PROVED_MAX_MS_OWNER ago. Refusals
   * for the cookie count against the sign-in's limits, under keys of their own. There is no wait in here, so an end of the
   * session comes wholly before a renewal, which then finds none, or wholly after it. A use of the session.
   */
  renew(ticket: string, cookies: Readonly<Record<string, string>>, address: string): RenewResult {
    const now = this.now();
    this.expireTickets(now);
    const s = this.find(ticket);
    if (!s || s.guest !== undefined) return { outcome: 'no-session', cookies: [] };
    const at = limitAddressKey(address);
    const keys = [`ra:${at}`, `rn:${s.accountId}|${at}`];
    if (keys.some((k) => this.limited(k, now))) return { outcome: 'limited', cookies: [] };
    const byOwn = this.holdsRenewal(s, cookies);
    const chain = this.liveChain(s.accountId, cookies, now);
    if (!byOwn && chain === undefined) {
      for (const k of keys) this.fail(k, now);
      return { outcome: 'refused', cookies: [] };
    }
    if (byOwn && s.renewedAt !== undefined && now - s.renewedAt < RENEW_REPEAT_MS_ADAPTATION && !this.links.leaving(s.accountId, now)) {
      const again = this.handedAgain(s, cookies);
      return { outcome: 'renewed', cookies: [], ...(again === null ? {} : { remember: again }) };
    }
    if (now >= s.proved + SIGN_IN_PROVED_MAX_MS_OWNER || this.signInBan(s.accountId, now) !== null || this.links.leaving(s.accountId, now)
      || this.entry.address(address, now) !== null) return { outcome: 'refused', cookies: [] };
    const given: CookieChange[] = [];
    if (!byOwn) {
      const token = randomBytes(RENEW_TOKEN_BYTES).toString('base64url');
      s.renew = sha256(token);
      given.push({ name: renewCookieName(s.accountId), value: token });
    }
    s.expires = Math.min(now + SESSION_ABSOLUTE_LIFETIME_MS, s.proved + SIGN_IN_PROVED_MAX_MS_OWNER);
    delete s.overdue;
    s.renewedAt = now;
    this.use(s, now);
    this.roll(s);
    const remember = (byOwn ? this.handedAgain(s, cookies) : null) ?? (chain === undefined ? null : this.rollChain(s, chain, cookies, now));
    return { outcome: 'renewed', cookies: given, ...(remember === null ? {} : { remember }) };
  }

  /** ROLLING-SIGN-IN: whether `cookies` are those of the session's own browser: its renewal cookie among them. */
  private holdsRenewal(s: Session, cookies: Readonly<Record<string, string>>): boolean {
    const own = cookies[renewCookieName(s.accountId)];
    return own !== undefined && s.renew !== null && sameText(sha256(own), s.renew);
  }

  /**
   * ROLLING-SIGN-IN part B: the renewal that rotated the remember token may have been answered to nobody (a line lost on the
   * way), and the old token's grace is a minute. So the session's own browser, still showing the old one, is given the new
   * one again, however long after, while the chain stands at it; null otherwise. Shown the new one, it has arrived. No write.
   */
  private handedAgain(s: Session, cookies: Readonly<Record<string, string>>): CookieChange | null {
    const name = rememberCookieName(s.accountId), shown = cookies[name];
    if (s.handed === undefined || shown === undefined) return null;
    const hash = sha256(shown), newest = sha256(s.handed.token);
    if (sameText(hash, newest)) delete s.handed;
    if (s.handed === undefined || !sameText(hash, s.handed.from) || !this.store.account(s.accountId)?.tokens.some((t) => sameText(t.hash, newest))) return null;
    return { name, value: s.handed.token };
  }

  /** Whether the account's live session is that of the browser whose `cookies` these are (`AccountHands.renewedBy`). */
  private renewedBy(accountId: number, cookies: Readonly<Record<string, string>>): boolean {
    const s = this.byAccount.get(accountId);
    return s !== undefined && this.holdsRenewal(s, cookies);
  }

  /** ROLLING-SIGN-IN: the account's live session keeps its hours and is renewed no more, over a restart too (`AccountHands.renewNoMore`). */
  private renewNoMore(accountId: number, now: number): void {
    const s = this.byAccount.get(accountId);
    if (s === undefined) return;
    s.proved = Math.min(s.proved, now - SIGN_IN_PROVED_MAX_MS_OWNER);
    delete s.renewedAt;
    this.roll(s);
  }

  /** ROLLING-SIGN-IN: the account's chain whose live token `cookies` carry, unexpired; read only, nothing touched or dropped. */
  private liveChain(accountId: number, cookies: Readonly<Record<string, string>>, now: number): RememberToken | undefined {
    const presented = cookies[rememberCookieName(accountId)];
    const account = this.store.account(accountId);
    if (presented === undefined || !account) return undefined;
    const hash = sha256(presented), found = chainOf(account.tokens, hash);
    if (found === undefined || !(sameText(found.hash, hash) || inGrace(found, hash, now))) return undefined;
    return now - found.chainBorn >= REMEMBER_CHAIN_MAX_MS_OWNER || found.lastUsed < now - REMEMBER_TOKEN_IDLE_MS_OWNER ? undefined : found;
  }

  /**
   * ROLLING-SIGN-IN part B: a remembered browser's chain, used with its session's renewal: rotated once it is
   * REMEMBER_ROTATE_AFTER_MS_OWNER old, as at a sign-in, which also starts its idle window again; younger, left without a
   * write (this runs once an hour a page). A token in its grace is answered with the chain's newest, never rotated again.
   */
  private rollChain(s: Session, chain: RememberToken, cookies: Readonly<Record<string, string>>, now: number): CookieChange | null {
    const name = rememberCookieName(s.accountId), hash = sha256(cookies[name]!);
    this.pruneRotations(now);
    if (!sameText(chain.hash, hash)) {
      const newest = this.rotatedTo.get(hash)?.token;
      return newest === undefined ? null : { name, value: newest };
    }
    if (now - chain.created < REMEMBER_ROTATE_AFTER_MS_OWNER) return null;
    const token = randomBytes(REMEMBER_TOKEN_BYTES).toString('base64url');
    this.store.rotateRememberToken(chain.hash, sha256(token));
    this.rotatedTo.set(hash, { token, until: now + REMEMBER_ROTATE_GRACE_MS_OWNER });
    s.handed = { from: hash, token };
    return { name, value: token };
  }

  /** ROLLING-SIGN-IN: what a session's row says of its end, for the next batch: in the row itself while that is not written yet. */
  private roll(s: Session): void {
    const roll: SessionRoll = { expires: s.expires, renew: s.renew, proved: s.proved };
    const put = this.puts.get(s.key);
    if (put) this.puts.set(s.key, { ...put, ...roll }); else this.rolls.set(s.key, roll);
  }

  /** A session's end in memory: dropped, its pending use and renewal forgotten, `onEnd` told. */
  private end(s: Session, tookOver = false): void {
    this.byTicket.delete(s.key);
    this.touched.delete(s.key);
    this.rolls.delete(s.key);
    if (this.byAccount.get(s.accountId) === s) this.byAccount.delete(s.accountId);
    if (s.guest !== undefined) this.guestNames.delete(nameKey(s.guest));   // FG-28: its name free again
    this.onEnd(s.accountId, tookOver);
  }

  /** The live session a ticket names (by its SHA-256), or undefined. */
  private find(ticket: unknown): Session | undefined {
    return typeof ticket === 'string' && ticket !== '' ? this.byTicket.get(sha256(ticket)) : undefined;
  }

  /** NET-DRAIN: a use, written with the next batch (`SESSION_TOUCH_FLUSH_MS`). */
  private use(s: Session, now: number): void {
    s.issued = now;
    if (s.guest === undefined) this.touched.set(s.key, now);   // FG-28: a guest's use is never written
  }

  /**
   * SVC-07a's bearer: the live session a ticket names -- its account and the account's own name, from the store, never
   * from a page -- or null. A use: the session's idle clock (`SESSION_SILENT_MS_READING`, NU-16b; a guest's is its
   * socket's, below) starts again.
   *
   * FG-28 (OT.R55 clause 1, forge only): a guest's ticket is no session to this call unless the caller is the forge's and
   * says so (`{ guests: true }`: `forgeBearerIdentify`, `attach`), when it answers the guest's id and name marked
   * `guest: true` -- not a use for a guest (FG-28b: its clock is its socket's, from its make or its last `detach`). So
   * every bearer that does not ask -- `/lobby/*`, `/lobby/loadout`, the modern UI's reads, `/clan/*`
   * (`bearerIdentify`), the replays (`replay/http.ts`) -- answers a guest as no session (401, or nobody), with no change
   * of its own; a refused guest's ticket is not used (its idle clock runs on).
   */
  sessionOf(ticket: string, opts: { guests?: boolean } = {}): SessionAccount | null {
    const now = this.now();
    this.expireTickets(now);
    const s = this.find(ticket);
    if (s?.guest !== undefined) {
      if (opts.guests !== true) return null;
      // FG-28b (OT.R55: "ended when its seat leaves"): a guest lives by its socket, so its lookup is never a use -- no
      // forge request, answered or refused, restarts its idle clock; `attach` holds it, `detach` starts the clock.
      return { accountId: s.accountId, name: s.guest, guest: true };
    }
    const account = s ? this.store.account(s.accountId) : null;
    if (!s || !account) return null;
    this.use(s, now);
    return { accountId: account.id, name: account.name };
  }

  /**
   * SESSION_TAKEN_OVER_REASON: why a ticket names no session -- `'taken-over'` while it is one a takeover displaced (until
   * that session's absolute end), else null (a live ticket, a logout's, an expiry's, an unknown one, or after a restart).
   * Not a use. OPS-A2: `'banned'` (ACCOUNT_BANNED_REASON) for one a ban ended (`applyBan`), kept the same way.
   */
  endedBy(ticket: string): SessionEndReason | null {
    if (typeof ticket !== 'string' || ticket === '' || this.find(ticket) !== undefined) return null;
    const key = sha256(ticket);
    const d = this.displaced.get(key);
    if (d === undefined) return null;
    if (this.now() > d.until) { this.forgetDisplaced(key); return null; }
    return d.reason;
  }

  /** SESSION_TAKEN_OVER_REASON, ACCOUNT_BANNED_REASON: an ended session's ticket kept with its reason; the account's earlier one forgotten. */
  private displace(s: Session, reason: SessionEndReason): void {
    const before = this.displacedOf.get(s.accountId);
    if (before !== undefined) this.displaced.delete(before);
    this.displaced.set(s.key, { until: s.expires, accountId: s.accountId, reason });
    this.displacedOf.set(s.accountId, s.key);
  }

  /**
   * OPS-A2: whether the account is refused now (`EntryRules.accountSeated` on this service's clock) -- the bridge's
   * question at a game's join, its seat's pass and the retoken (`SessionKeeper.banned`). A guest (no account row) never is.
   * No clock read the gate did not make before OPS-A2 where it can be avoided --
   * the account's ban history is read first (the hosted edition's rule), and the clock is read only when the
   * account has a ban to judge (`EntryRules.accountSeated`); `now`, when the caller has one, is used instead of
   * this service's clock. No call site has a `now` in scope today (the bridge's join, seat pass and retoken, the mint).
   */
  banned(accountId: number, now?: number): boolean {
    if (accountId <= 0) return false;
    return this.entry.accountSeated(accountId, () => now ?? this.now());
  }

  /**
   * OPS-A2: a ban applied: the account's sessions end. Answers how many sessions ended and how many chains were retired.
   */
  applyBan(accountId: number, now: number): { sessions: number; chains: number } {
    if (accountId <= 0 || this.signInBan(accountId, now) === null) return { sessions: 0, chains: 0 };
    const entry = this.cleared.get(accountId);
    if (entry !== undefined) {
      this.cleared.delete(accountId);
      // LATER 2058 (1): its `old` kept aside while its window runs and the stand-in is still the account's
      if (windowOpen(entry, now, this.mono()) && this.store.account(accountId)?.passwordHash === entry.mark) this.setAside(accountId, entry);
    }
    const s = this.byAccount.get(accountId);
    let sessions = 0, chains = 0;
    // Each step whatever one before it throws; then the first fault goes on to the caller, any other logged
    const faults: unknown[] = [];
    const step = (run: () => void): void => { try { run(); } catch (e) { faults.push(e); } };
    if (s !== undefined && s.guest === undefined) {
      sessions = 1;
      step(() => { this.expire(s); });
      step(() => { this.displace(s, ACCOUNT_BANNED_REASON); });
    } else step(() => { this.logOffSeated(accountId, 'ban'); });
    step(() => { chains = this.retireChains(accountId); });
    step(() => { this.links.stays(accountId, now); });
    if (faults.length > 0) {
      const tries = (this.bansOwed.get(accountId)?.tries ?? 0) + 1;
      if (tries === 1 || tries % OWED_SAID_EVERY === 0) for (const e of faults.slice(1)) this.log({ level: 'error', msg: 'another step of an account\'s log-off failed', error: faultName(e) });
      throw faults[0];
    }
    return { sessions, chains };
  }

  /**
   * MODERATION-CORE (LATER 1682): a kick -- the account's live session ends now, whatever holds it, told as any end is
   * (`onEnd`: the room service's logoff frees its briefing room and its lobby game's seat, the bridge's local seat), its
   * ticket's next request told KICKED_REASON. Unlike `applyBan` nothing lasts: the remember chains are kept and the account
   * signs in again at once. AB-4: a seat in a game placed on a host is freed there by the existing push -- `onEnd`'s logoff
   * unseats the account and the placement tells its host `seatFreed` (4008), which closes the seat mid-match too.
   * Answers how many sessions ended (0 or 1).
   */
  kick(accountId: number): number {
    if (accountId <= 0) return 0;
    const ended = this.endSession(accountId);
    if (ended === 0) this.logOffSeated(accountId, 'kick');
    return ended;
  }

  /** A kick's end of the account's live session, and no more: what a removal, a reset and an unlink end. Answers how many ended (0 or 1). */
  private endSession(accountId: number): number {
    if (accountId <= 0) return 0;
    const s = this.byAccount.get(accountId);
    if (s === undefined || s.guest !== undefined) return 0;
    try { this.expire(s); } finally { this.displace(s, KICKED_REASON); }   // the ticket answers kicked, whatever an end's listener throws
    return 1;
  }

  /** A banned or kicked account is logged off with or without a live session; its seat is freed as at a session's end, and the log says so. */
  private logOffSeated(accountId: number, act: 'ban' | 'kick'): void {
    const game = this.gameOf(accountId);
    try { this.onEnd(accountId); } finally {
      if (game !== null && this.gameOf(accountId) === null) this.log({ level: 'info', msg: 'a seat ended with no session', act, account: accountId, game });
    }
  }

  /**
   * LATER 2042, THE STAFF PASSWORD RESET (R543 / R545; called by the operator's surface):
   * the account cleared. Refused, nothing changed, for an id no account holds ('unknown account') or an account actively
   * banned now ('banned'; read before anything is set, and again after the hash's wait). Else: the hash of
   * PASSWORD_RESET_SECRET_BYTES random bytes -- made, hashed and forgotten here, never logged -- becomes the account's hash
   * (`setPasswordHash`, which drops every remember chain; the chains' grace answers go first, `retireChains`), so the old
   * password and every remember cookie stop working at once; the live session ends as a kick ends it (`kick`: its ticket
   * told KICKED_REASON); and the account is listed for PASSWORD_RESET_WINDOW_MS_ADAPTATION, replacing an earlier entry
   * (running it again is free). The hash and the set have no wait between. Answers the window's end.
   * R552: the entry keeps, as `old`, the hash this reset replaces -- or, when it replaces the stand-in of a window still
   * running (a second reset before any claim), that window's `old`, so "the old password" stays the player's own; a stand-in
   * whose window has ended keeps none (the ruling: the old hash is gone at the window's end).
   * RESET-LIFTS-LOCK (the owner, 2026-12-23): `forgive` is the last act, after every refusal: a refused reset gives
   * nothing back.
   */
  async resetPassword(accountId: number): Promise<PasswordResetAnswer> {
    if (!Number.isSafeInteger(accountId) || accountId <= 0 || this.store.account(accountId) === null) return { outcome: 'unknown account' };
    if (this.banned(accountId)) return { outcome: 'banned' };
    if (this.links.linked(accountId)) return { outcome: 'linked' };
    const mark = await this.hasher.hash(randomBytes(PASSWORD_RESET_SECRET_BYTES).toString('base64url'));
    const now = this.now();
    const account = this.store.account(accountId);
    if (account === null) return { outcome: 'unknown account' };
    const { name, passwordHash: current } = account;
    if (this.signInBan(accountId, now) !== null) return { outcome: 'banned' };
    if (this.links.linked(accountId)) return { outcome: 'linked' };
    const mono = this.mono();
    const prior = this.cleared.get(accountId);
    const running = prior !== undefined && windowOpen(prior, now, mono);
    // LATER 2058 (1): with no entry listed, an exclusion from a ban or staff unlink whose stand-in is still the account's hash
    // gives its `old` while its window runs -- never the stand-in itself; past its window, none (the ruling: gone at the end)
    const aside = prior === undefined ? this.resetExclusions.get(accountId) : undefined;
    const old = prior !== undefined && current === prior.mark ? (running ? prior.old : undefined)
      : aside !== undefined && current === aside.mark ? (windowOpen(aside, now, mono) ? aside.old : undefined)
        : current;
    // Review B: every stored session row of the account deleted NOW, as a logoff's is (`logout`), never left to the sweep's
    // batch -- a crash before it would restore the old session at the start. The rows written: the live session's (unless
    // its row is still queued: `kick` forgets that one, never written) and any end's delete still queued. A refused
    // delete throws here, before anything has changed (the route answers 500; nothing reset).
    const live = this.byAccount.get(accountId);
    const rows = [...this.drops].filter(([, id]) => id === accountId).map(([key]) => key);
    if (live !== undefined && live.guest === undefined && !this.puts.has(live.key)) rows.push(live.key);
    this.store.dropSessions(rows);
    this.retireChains(accountId);
    this.store.setPasswordHash(accountId, mark);
    this.endSession(accountId);
    for (const key of rows) this.drops.delete(key);
    const until = now + PASSWORD_RESET_WINDOW_MS_ADAPTATION;
    const end = mono + PASSWORD_RESET_WINDOW_MS_ADAPTATION;
    this.cleared.set(accountId, old === undefined ? { until, end, mark } : { until, end, mark, old });
    this.resetExclusions.delete(accountId);                      // LATER 2058 (1): used once, by this reset
    return { outcome: 'reset', until, unlocked: this.forgive(name, now) };
  }

  /** An account unlinked by staff, its new hash written: what it remembered is forgotten, no reset is open, and its old password is not taken for a new one. */
  private unlinked(accountId: number, was: Unlinked): void {
    for (const chain of was.tokens) for (const hash of [chain.hash, ...chain.retired]) this.rotatedTo.delete(hash);
    this.cleared.delete(accountId);
    if (was.old !== null) {
      this.resetExclusions.set(accountId, {
        mark: was.mark, old: was.old, until: was.at + PASSWORD_RESET_WINDOW_MS_ADAPTATION, end: was.mono + PASSWORD_RESET_WINDOW_MS_ADAPTATION,
      });
    } else this.resetExclusions.delete(accountId);
    this.endSession(accountId);
  }

  /** OPS-A2: every remember chain of the account dropped (`dropChain`, the rotated-out hashes and grace answers with each); how many. */
  private retireChains(accountId: number): number {
    const chains = [...(this.store.account(accountId)?.tokens ?? [])];
    for (const chain of chains) this.dropChain(chain);
    return chains.length;
  }

  /** SESSION_TAKEN_OVER_REASON: a displaced ticket forgotten (its account's entry with it). */
  private forgetDisplaced(key: string): void {
    const d = this.displaced.get(key);
    if (d === undefined) return;
    this.displaced.delete(key);
    if (this.displacedOf.get(d.accountId) === key) this.displacedOf.delete(d.accountId);
  }

  /** HARD-SEAT: whether the ticket names a live session now -- not a use: no idle clock restarted. */
  isLive(ticket: string): boolean {
    this.expireTickets(this.now());
    return this.find(ticket) !== undefined;
  }

  /**
   * SVC-15a (research 268 §1.2): the account's current login (ms; the session's `born`, kept across a restart), or null
   * when no session of it is live -- what PLAYER INFO's minutes run from (`FUN_002fab80` D:L198525-198532). Not a use.
   */
  loginAt(accountId: number): number | null {
    this.expireTickets(this.now());
    return this.signedInAt(accountId);
  }

  /**
   * `loginAt` with no session ended by the asking -- a host's hello asks it before the seat that holds the
   * session is there. A session past its bound is still answered until the sweep ends it.
   */
  signedInAt(accountId: number): number | null {
    return this.byAccount.get(accountId)?.born ?? null;
  }

  /**
   * A match socket holds the session (the hello's ticket): it no longer idles out until every socket has `detach`ed.
   * FG-28: a guest's too (`guest: true`) -- the bridge's `mapSeat` seats the forge lobby's guest by its ticket (HARD-SEAT's
   * one seat, OT.R55); the bridge's `join` into a lobby game still refuses it (the lobby never seated it: `/lobby/*` is
   * no session to a guest).
   */
  attach(ticket: string): SessionAccount | null {
    const who = this.sessionOf(ticket, { guests: true });
    if (who) this.find(ticket)!.sockets++;
    return who;
  }

  /**
   * A match socket of the session closed: its idle clock starts from now once no socket holds it. LATER 50: `use: false`
   * for a hello refused at once (the bridge's `join` before its load, `mapSeat`'s refusals) -- it never held the
   * session, so it is no use and its clock runs on, as a refused guest's bearer's does (`sessionOf`, FG-28b).
   */
  detach(ticket: string, opts: { use?: boolean; parked?: boolean } = {}): void {
    const s = this.find(ticket);
    if (!s || s.sockets === 0) return;
    s.sockets--;
    // PARKED_SEAT_NOT_HOLDING_ADAPTATION: a parked seat's end (`parked`) gives its mark back with its socket.
    if (opts.parked === true && (s.parked ?? 0) > 0) s.parked = s.parked! - 1;
    if ((s.parked ?? 0) > s.sockets) s.parked = s.sockets;
    if (opts.use !== false) this.use(s, this.now());
  }

  /**
   * PARKED_SEAT_NOT_HOLDING_ADAPTATION: a match socket of the session closed without the page's `bye` and its seat is
   * parked (the room holds it for its page's retry; its `detach`, with `parked: true`, comes at the park's end). It still
   * keeps the session from idling out, but no longer holds it against a login (`loginCounted`'s takeover).
   */
  park(ticket: string): void {
    const s = this.find(ticket);
    if (!s || (s.parked ?? 0) >= s.sockets) return;
    s.parked = (s.parked ?? 0) + 1;
  }

  /**
   * SA-6 (SA.R18): a host released the account's seat (or central freed it, or the host's grace ended): as a socket's
   * close, the session's idle clock starts from now. Nothing for an account with no live session.
   */
  unheld(accountId: number): void {
    const s = this.byAccount.get(accountId);
    if (s) this.use(s, this.now());
  }

  /** A socket of this process holds the session, or (SA-6) a host holds the account's seat. */
  private held(s: Session): boolean {
    return s.sockets > 0 || this.remoteHeld(s.accountId);
  }

  /** PARKED_SEAT_NOT_HOLDING_ADAPTATION: held by a live connection -- a socket here not parked, or a host's hold not parked. */
  private liveHeld(s: Session): boolean {
    return s.sockets - (s.parked ?? 0) > 0 || this.remoteLive(s.accountId);
  }

  /**
   * Ends every session idle past its bound (an account's `SESSION_SILENT_MS_READING`, NU-16b; a guest's
   * `SOCKET_TICKET_MS`) or past `SESSION_ABSOLUTE_LIFETIME_MS` (each told, their rows deleted in one write); writes
   * the last uses once `SESSION_TOUCH_FLUSH_MS` has passed since the last batch. `main.ts` runs it once a second.
   */
  sweepSessions(): void {
    const now = this.now();
    this.links.sweep(now);
    // Lane NAMES: a deleted name's hold past its end goes (DELETED_NAME_HOLD_MS_ADAPTATION); a store that refuses now is
    // asked again at the next sweep -- never a throw from the timer
    try { this.store.pruneNameHolds(now); } catch { /* the next sweep */ }
    this.expireTickets(now);
    // SESSION_TAKEN_OVER_REASON: a displaced ticket past its session's absolute end is forgotten.
    for (const [key, d] of this.displaced) if (now > d.until) this.forgetDisplaced(key);
    // LATER 2042: a cleared account past its window on either clock is forgotten (the claim's own read drops it too); it
    // stays unclaimable.
    const mono = this.mono();
    for (const [id, e] of this.cleared) if (!windowOpen(e, now, mono)) this.cleared.delete(id);
    for (const [id, e] of this.resetExclusions) if (!windowOpen(e, now, mono)) this.resetExclusions.delete(id);   // LATER 2058 (1)
    // F4 of SVC-03a's review: the grace answers (raw tokens) go once their grace is over, each second; the remember
    // chains past their idle window or cap at most once an hour. Neither may throw from the timer.
    this.pruneRotations(now);
    for (const [id, times] of this.signIns) if (now - times.at(-1)! >= SIGN_INS_WINDOW_MS_ADAPTATION) this.signIns.delete(id);
    for (const id of [...this.bansOwed.keys()]) this.enforceBan(id, now);
    if (now - this.lastTokenSweep >= REMEMBER_SWEEP_EVERY_MS) {
      this.lastTokenSweep = now;
      try {
        this.sweep();
        if (this.tokenSweepFailing) { this.tokenSweepFailing = false; this.log({ level: 'info', msg: 'remember tokens swept again' }); }
      } catch (e) {
        if (!this.tokenSweepFailing) {
          this.tokenSweepFailing = true;
          this.log({ level: 'warn', msg: 'remember tokens not swept; tried again in an hour', error: e instanceof StoreError ? e.code : e instanceof Error ? e.constructor.name : typeof e });
        }
      }
    }
    if (this.flushFailing && now < this.retryAt) return;
    if (this.puts.size > 0 || this.drops.size > 0 || this.rolls.size > 0 || now - this.lastFlush >= this.touchFlushMs) this.flushSessions();
  }

  /**
   * NET-DRAIN: what is not yet written -- the logins' rows, the expiries' deletes, the last uses -- in one transaction, at
   * the sweep (a row or a delete waiting: the next second; only uses: each `touchFlushMs`) and at the stop (`main.ts`);
   * nothing pending, no store call. It never throws: it runs from `main.ts`'s one-second timer, where a throw would reach
   * the last resort and end every round. A refused write (busy behind a live `.backup`, stale after a restore, a full
   * disk) keeps everything for the next flush and is logged once, until a flush is written again.
   */
  flushSessions(): void {
    this.lastFlush = this.now();
    if (this.touched.size === 0 && this.puts.size === 0 && this.drops.size === 0 && this.rolls.size === 0) return;
    const batch = new Map(this.touched);
    const puts = [...this.puts.values()];
    const drops = [...this.drops.keys()];
    const rolls = new Map(this.rolls);
    try {
      this.store.writeSessions({ drop: drops, put: puts, touch: batch, roll: rolls });
    } catch (e) {
      this.retryMs = this.retryMs === 0 ? 1000 : Math.min(this.retryMs * 2, SESSION_FLUSH_RETRY_MAX_MS);
      this.retryAt = this.lastFlush + this.retryMs;
      if (!this.flushFailing) {
        this.flushFailing = true;
        this.log({ level: 'warn', msg: 'session uses not written; kept for the next flush', error: e instanceof StoreError ? e.code : e instanceof Error ? e.constructor.name : typeof e });
      }
      return;
    }
    for (const [key, at] of batch) if (this.touched.get(key) === at) this.touched.delete(key);
    for (const row of puts) if (this.puts.get(row.hash) === row) this.puts.delete(row.hash);
    for (const key of drops) this.drops.delete(key);
    for (const [key, roll] of rolls) if (this.rolls.get(key) === roll) this.rolls.delete(key);
    this.retryMs = 0;
    if (this.flushFailing) { this.flushFailing = false; this.log({ level: 'info', msg: 'session uses written again' }); }
  }

  /**
   * A new password (an operator's tool: no screen of the original changes one). Every remember token of the account
   * is dropped with it (the store's `setPasswordHash`; R7 section 7 item 5), and the live session ends with them, in a
   * match too (ROLLING-SIGN-IN: a sign-in made with the old password must not renew on).
   */
  async setPassword(accountId: number, password: string): Promise<number> {
    if (!fitsField(password, PASSWORD_WIDTH)) return MEDIUS.RegistrationFailed;
    const hash = await this.hasher.hash(password);
    if (this.links.linked(accountId)) return MEDIUS.RegistrationFailed;
    this.retireChains(accountId);
    this.store.setPasswordHash(accountId, hash);
    this.endSession(accountId);
    return MEDIUS.Success;
  }

  /**
   * Drops every remember chain idle past REMEMBER_TOKEN_IDLE_MS_OWNER or (SVC-03a) at or past its
   * REMEMBER_CHAIN_MAX_MS_OWNER cap, the rotated-out hashes with each; returns how many. The grace answers past their
   * grace go too.
   */
  sweep(): number {
    const now = this.now();
    this.pruneRotations(now);
    return this.store.dropRememberTokensIdleSince(now - REMEMBER_TOKEN_IDLE_MS_OWNER, now - REMEMBER_CHAIN_MAX_MS_OWNER);
  }

  private expireTickets(now: number): void {
    const gone: Session[] = [];
    for (const s of this.byTicket.values()) {
      // NU-16b: an account's session no socket holds and none claimed -- SESSION_SILENT_MS_READING from its last use.
      const idle = s.guest === undefined && !s.claimed && !this.held(s) && now - s.issued > SESSION_SILENT_MS_READING;
      // FG-28: a guest's idle bound -- no socket holding it for SOCKET_TICKET_MS, claimed or not.
      const guestIdle = s.guest !== undefined && !this.held(s) && now - s.issued > SOCKET_TICKET_MS;
      if (idle || guestIdle || ((now > s.expires || s.overdue !== undefined) && !this.holdBack(s, now))) gone.push(s);
    }
    for (const s of gone) this.expire(s);
  }

  /**
   * ROLLING-SIGN-IN: a session past its end, held back while its seat is in a running match (MATCH_HOLD_MS_ADAPTATION) or,
   * for at most ROOM_HOLD_MS_ADAPTATION, in an endless room.
   */
  private holdBack(s: Session, now: number): boolean {
    if (s.guest !== undefined) return false;
    const where = this.playing(s.accountId);
    s.overdue ??= s.expires;
    if (where === null || (where === 'room' && now > s.overdue + ROOM_HOLD_MS_ADAPTATION)) return false;
    if (now > s.expires) { s.expires = now + MATCH_HOLD_MS_ADAPTATION; this.roll(s); }
    return true;
  }

  /**
   * A session's end by the server's word -- its idle or absolute expiry, or a login's takeover (SESSION_TAKEOVER_ADAPTATION):
   * NET-DRAIN, its row deleted with the sweep's batch (`flushSessions`), never here -- this runs on the requests' path too;
   * a row never written is simply forgotten (FG-28: a guest's never had one); then ended and told (`end`).
   */
  private expire(s: Session, tookOver = false): void {
    if (s.guest === undefined && !this.puts.delete(s.key)) this.drops.set(s.key, s.accountId);
    this.end(s, tookOver);
  }

  /** How many keys the attempt and create limits hold (tests: the map stays bounded by its window). */
  attemptKeyCount(): number {
    return this.attempts.size;
  }

  private limited(key: string, now: number, limit = LOGIN_ATTEMPTS_PLACEHOLDER): boolean {
    const a = this.attempts.get(key);
    if (a && now - a.since > LOGIN_WINDOW_MS_PLACEHOLDER) this.attempts.delete(key);
    return (this.attempts.get(key)?.failures ?? 0) >= limit;
  }

  /** How long until `key`'s window ends, in ms; 0 where the key is not at its limit. */
  private waitMs(key: string, now: number, limit = LOGIN_ATTEMPTS_PLACEHOLDER): number {
    const a = this.attempts.get(key);
    return a && a.failures >= limit ? Math.max(0, a.since + LOGIN_WINDOW_MS_PLACEHOLDER - now + 1) : 0;
  }

  /**
   * RETRY_AFTER_ADAPTATION: the wait a create or a sign-in answered `limited` is told, in whole seconds. It reads the same
   * windows the limits do, counts nothing and forgets nothing.
   */
  createWaitS(address: string): number {
    const now = this.now();
    return waitS(this.waitMs(createLimitKey(address), now, CREATE_ATTEMPTS_PLACEHOLDER), this.waitMs(CREATES_TOTAL_KEY, now, D9_CREATES_TOTAL_PLACEHOLDER));
  }

  loginWaitS(name: string, address: string): number {
    const now = this.now();
    return waitS(...loginLimitKeys(name, address).map((k) => this.waitMs(k, now)));
  }

  /** Counts one attempt against `key`, a login's under its `name` too; returns the entry it was counted in (`release` gives it back). */
  private fail(key: string, now: number, name?: string): Attempts {
    // Once per window, every key whose window has ended is forgotten: distinct names and addresses that are never
    // checked again do not grow the map past one window's worth.
    if (now - this.lastPrune > LOGIN_WINDOW_MS_PLACEHOLDER) {
      for (const [k, a] of this.attempts) if (now - a.since > LOGIN_WINDOW_MS_PLACEHOLDER) this.attempts.delete(k);
      this.lastPrune = now;
    }
    let a = this.attempts.get(key);
    if (a) a.failures++;
    else this.attempts.set(key, (a = { failures: 1, since: now }));
    if (name !== undefined) {
      const names = (a.names ??= new Map());
      const tally = names.get(name);
      if (tally) tally.failures++;
      else names.set(name, { failures: 1 });
    }
    return a;
  }

  /**
   * Gives back one attempt `fail` counted in `slot`. A slot whose key has since been dropped (its window ended, or a
   * success reset the name) is left alone; a key left with no attempts is forgotten, so its window starts again at its
   * next failure. A login's whose name's tally is no longer the one it was counted in was given back by a staff reset
   * meanwhile (`forgive`): left alone, so it never takes a later attempt's count.
   */
  private release(key: string, slot: Attempts, name?: string, tally?: NameTally): void {
    if (this.attempts.get(key) !== slot) return;
    if (name !== undefined && tally !== undefined) {
      if (slot.names?.get(name) !== tally) return;
      if (--tally.failures <= 0) slot.names?.delete(name);
    }
    if (--slot.failures <= 0) this.attempts.delete(key);
  }

  /**
   * RESET-LIFTS-LOCK: gives back every failed login counted against `name`, from every address, and no other name's.
   * Answers how many connections (`limitAddressKey`) the limit held at `now` and holds no longer: a number, never which.
   */
  private forgive(name: string, now: number): number {
    const typed = nameKey(name);
    const unlocked = new Set<string>();
    for (const [key, a] of this.attempts) {
      const mine = a.names?.get(typed)?.failures;
      if (mine === undefined) continue;
      const locked = this.limited(key, now);
      a.failures -= mine;
      a.names!.delete(typed);
      if (locked && a.failures < LOGIN_ATTEMPTS_PLACEHOLDER) unlocked.add(key.slice(key.startsWith('a:') ? 2 : `n:${typed}|`.length));
      if (a.failures <= 0) this.attempts.delete(key);
    }
    return unlocked.size;
  }
}

/** The key a create is counted under: its address, as a sign-in's. */
const createLimitKey = (address: string): string => `c:${limitAddressKey(address)}`;

/** The two keys a sign-in is counted under: its address, and the name from that address. */
function loginLimitKeys(name: unknown, address: string): string[] {
  const at = limitAddressKey(address);
  return [`a:${at}`, `n:${nameKey(String(name))}|${at}`];
}
/**
 * RETRY_AFTER_ADAPTATION (PSYNC-2; product track, an adaptation: accounts have no original): the longest wait of the limits
 * met, in whole seconds rounded up; with none met the server was only busy (a full hash queue, too many at once), and that
 * passes in seconds, not at a window's end.
 */
export const RETRY_AFTER_BUSY_S_ADAPTATION = 10;
const waitS = (...ms: readonly number[]): number => Math.ceil(Math.max(0, ...ms) / 1000) || RETRY_AFTER_BUSY_S_ADAPTATION;

/** The account services' hasher unless one is handed (`passwordHash.ts`: argon2id on a worker thread when its file is found). */
const defaultHasher = argon2Hasher();
/** The key D9_CREATES_TOTAL_PLACEHOLDER counts under (no address key starts `t:`). */
const CREATES_TOTAL_KEY = 't:create';

/** The password's argon2id hash, a PHC string (`$argon2id$v=19$m=...,t=...,p=...$salt$hash`), through the shared queue. */
export function hashPassword(password: string): Promise<string> {
  return defaultHasher.hash(password);
}

/** Checks a password against its stored hash; false for a hash this service cannot read. */
export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return defaultHasher.verify(password, hash);
}
