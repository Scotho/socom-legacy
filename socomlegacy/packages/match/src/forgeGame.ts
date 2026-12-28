import type { ServerEvent } from '../../viewer/src/sim';
import type { LayoutSettings } from '../../viewer/src/forge/layout';
import { roomOptionsOf } from '../../viewer/src/forge/settings';
import { MAX_PLAYERS } from '../../viewer/src/net/protocol';
import { ChatRateLimit, GAME_CHAT_SCOPE, chatCut, gameChatReaches, gameChatScope, roundChatReaches, type GameChatSide, type RoundChatSeat } from './gameChat';
import { PreMatch, type PreMatchAction, type PreMatchAnswer, type PreMatchView } from './gameLobby';
import { LOAD_BARRIER_TIMEOUT_PLACEHOLDER, SEAT_FREED_CLOSE } from './gameRules';
import type { Conn, Room, RoomOptions } from './room';
import type { GameSeat } from './server';

/**
 * SA-7i P1 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R14; FG.R20, FG.R21, FG.R24): **a forge lobby's
 * driver** -- the half of a forge lobby that drives its `Room`, moved here unchanged from `central/src/forgeLobby.ts`
 * (FG-25's `ForgeLobbies`), so one module serves central's in-process lobbies today and a host's forge process in SA-7i's
 * later parts. Central's `forgeLobby.ts` keeps the **registry**: the lobby's name, layout, listing, password and its
 * admitted accounts, the bars, the guests (OT.R55, FG-28) and the one-lobby-per-host index; the routes stay central's.
 *
 * What it drives, as FG-25..FG-48 built it (the comments below are theirs, moved with the code):
 * - the seats (its lobby key, its room id and socket, its name, its account, whether the host ticket seated it), an
 *   account's room token keeping its key across a takeover, a ticketless seat named `Guest-<n>` (FG.R21);
 * - `PreMatch` (`gameLobby.ts`, imported as is): READY, SWITCH SIDES, the host's launch, the countdown, the return to the
 *   lobby after an abandoned match or a full game (H460: OT.R129's free lobby); the `gameLobby` event to every seat
 *   (the bridge's `tell`), a refusal's reason to its requester;
 * - the lobby's chat (the bridge's `chatLine` without the services);
 * - the host's star and its hand-on to a successor (FG-48c), the registry's half (the host account, its index, the old
 *   ticket dead, the account admitted) through `ForgeGameHooks.handedOn`;
 * - the kick's close (`FORGE_LOBBY_KICKED`) and the lobby's (`FORGE_LOBBY_CLOSED`);
 * - the room's options (FG.R18, FG.R20: classic, held for the launch, the layout's settings, FG-29's team size above 16)
 *   and the clocks the registry's empty and idle bounds read.
 *
 * **Product track, an adaptation** (FG.R2): nothing of the game's behaviour changes -- the room is the match server's own
 * `Room`, the pre-match the game lobby's `PreMatch`; `room.ts`, `gameLobby.ts` and `forgeSimMap.ts` are not touched.
 */

/** The close of a lobby's sockets when the lobby goes (its host's close, empty, idle): the game's end's code (`GAME_ENDED_CLOSE`). */
export const FORGE_LOBBY_CLOSED = { code: 4007, reason: 'lobby closed' } as const;

/**
 * FG-48b: the close of a seat its host kicked (`kick`), the forge's own code -- a server policy, no original (the room's
 * own kick, `room.ts`'s 4002, is the game's vote and is not this). 4030 because every code below it the repository uses
 * or holds: 4000-4010 by `room.ts`, `server.ts`, `bridge.ts`, `net/protocol.ts` and `FORGE_LOBBY_CLOSED` (4007), and
 * 4010-4019 by `net/protocol.ts` as the server's join range. The page reads it by its code (the forge lobby client's
 * `FORGE_LOBBY_KICKED_CODE`); the reason is only the socket's text.
 */
export const FORGE_LOBBY_KICKED = { code: 4030, reason: 'kicked by the host' } as const;

/** How long a lobby with no seat stays (its host's page between the create and its hello, a reload), ms. A policy. */
export const FORGE_LOBBY_EMPTY_GRACE_MS = 60_000;
/** How long a lobby may sit unlaunched with no seat, READY, switch, launch or line, ms. A policy. */
export const FORGE_LOBBY_IDLE_MS = 30 * 60_000;

/** FG-48b: the refusal of a hello by an account its lobby's host kicked (barred for the lobby's life). */
export const FORGE_LOBBY_BARRED = 'the host removed you from this lobby';

/**
 * The refusal of a hello by a host ticket the lobby no longer honours (FG-48c: dead after a hand-on) -- the registry's own
 * words (`ForgeLobbies.join`); a placed lobby's driver closes a seat with them (`FORGE_NOT_THE_HOST_CLOSE`), as the local
 * hello is refused, when a hand-on central chose kills the ticket that seated it while the hand-on was pending.
 */
export const FORGE_NOT_THE_HOST = 'not the host';
/** FG-48a: the refusal of a hello a locked lobby has not admitted -- the registry's (`ForgeLobbies.join`) and a placed lobby's driver's (`admits`). */
export const FORGE_LOBBY_LOCKED = 'the lobby asks a password';

/** The close the match server gives that refusal (`MatchServer.joinForge`: 4003 and the refusal's words). */
export const FORGE_NOT_THE_HOST_CLOSE = { code: 4003, reason: FORGE_NOT_THE_HOST } as const;

/**
 * SA-7i's re-check (F6): how many kicks a placed lobby's driver remembers by number (a number asked again, answered as
 * judged); older ones are judged afresh. A server policy, no original.
 */
export const FORGE_JUDGED_MAX = 256;

const GUEST_PREFIX = 'Guest-';

/** What the driver asks of its registry (central's `forgeLobby.ts` today; a host's forge process later). */
export interface ForgeGameHooks {
  /** The lobby's id, for the log. */
  id: string;
  now: () => number;
  log: (entry: Record<string, unknown>) => void;
  /** Whether the registry still holds the lobby (a seat seated after its close is closed at once). */
  live: () => boolean;
  /** FG-48b: whether the account is barred (its host kicked it): never the lobby's successor. */
  barred: (accountId: number) => boolean;
  /** FG-48c: whether the account may take the lobby on -- not the host's own account, not a host of another lobby. */
  mayHost: (accountId: number, name: string) => boolean;
  /** FG-48c: the registry's half of a hand-on to `accountId` (the host account, its index, the old ticket dead, admitted). */
  handedOn: (accountId: number, name: string) => void;
  /**
   * The SA-7i review's re-check (the seat's call: central decides every placed lobby's hand-on): present, the driver never
   * picks a successor. Its host's LEAVE (`vacateHost`) or the host's socket's end clears the star -- no seat holds it --
   * and reports here the seats central chooses from (`ForgeHostLeft`); central's choice comes back as `handTo`. Absent
   * (a lobby central runs itself), the driver hands on at once, as FG-48c built it.
   */
  hostLeft?: (left: ForgeHostLeft) => void;
  /**
   * LATER 1684 F7 (MODERATION-CORE's chat gate; product track, an operations adaptation -- no original): whether the seat's
   * account's text chat is refused now -- central's `EntryRules.talkRefused` for a lobby it runs, the forge
   * process's set of central's `muteChanged` for a placed one (`MOD_MUTE_COVERS_ADAPTATION`). Its line goes nowhere,
   * silently, as a game lobby's; it still hears the others. A ticketless seat (FG.R21) is never asked. Absent, nobody.
   */
  muted?: (accountId: number) => boolean;
}

/** A seat as the successor's rule reads it: its id, its account (null ticketless), its name, the creator's mark, whether it plays. */
export interface ForgeSuccessorSeat { id: number; account: number | null; name: string; creator: boolean; player: boolean }

/**
 * The review's re-check: what a placed lobby's driver reports when its host leaves (`leave`: the LEAVE) or its socket goes
 * (`left`) -- the leaving seat's room id (null: no seat held the star) and every seat in join order, as they were then --
 * for central's choice by `forgeSuccessor`. `seq`: the hand-on's number (the redesign's review, F3/F5), from 1, which
 * central's answer echoes; an answer to any other number is not this hand-on's.
 */
export interface ForgeHostLeft { seq: number; why: 'leave' | 'left'; except: number | null; seats: ForgeSuccessorSeat[] }

/** The review's re-check: central's answer to hand-on `seq` -- the chosen seat by its room id and its account, or none (both null). */
export interface ForgeHandOnAnswer { seq: number; seat: number | null; account: number | null }

/**
 * FG-48c: whom the lobby goes to -- the pre-match star's order (`HOST_SUCCESSOR_READING`'s: the next player seat by join
 * order), skipping `except` (the leaving host's seat), the creator's seats, a ticketless seat (FG.R21: no bearer to prove
 * itself by), a watcher (F6, the seat's ruling of 2026-10-16), a barred account (the FG-48 batch review's F1: kicked, its
 * socket's close still to come) and an account that may not host (the host's own; a host of another lobby). Null: none.
 * One rule for both drivers: the local driver's `successor` and, for a placed lobby, central's choice (the review's
 * re-check), so a hand-on ends the same either way.
 */
export function forgeSuccessor(
  seats: readonly ForgeSuccessorSeat[], except: number | null, barred: (accountId: number) => boolean, mayHost: (accountId: number, name: string) => boolean,
): ForgeSuccessorSeat | null {
  for (const s of seats) {
    if (s.id === except || s.creator || s.account === null || !s.player) continue;
    if (barred(s.account)) continue;
    if (!mayHost(s.account, s.name)) continue;
    return s;
  }
  return null;
}

/** A seat as the registry asks for it (`ForgeLobbies.join`, after its checks). */
export interface ForgeSeating {
  /** The account's seat (its name and room token, its id), or null: FG.R21's ticketless seat, named `Guest-<n>`. */
  account: { name: string; session: string; accountId: number } | null;
  /** Seated by the lobby's host ticket: the SEALs and the star. */
  host: boolean;
  /** FG-48c: the host's account seated again: it takes the star back when no seat holds it. */
  hostAccount: boolean;
  watch: boolean;
}

/** What `findSeat` says of a seat, for the registry's kick. */
export interface ForgeSeatInfo { accountId: number | null; creator: boolean; hostSeat: boolean }

/** The pre-match's state as `GET /lobby/forge/lobby/<id>` answers it. */
export interface ForgeGameState {
  seats: { id: number; name: string; team: 'seal' | 'terrorist' | null; ready: boolean; host: boolean }[];
  countdown: number | null;
  launched: boolean;
}

/**
 * A seat: its lobby key, its room id and socket, its name, its account's id (null: FG.R21's ticketless seat), and FG-48b
 * whether it was seated by the host ticket (the creator's own: never kicked; FG-48c no longer the host's after a hand-on).
 */
interface SeatEntry { key: number; roomId: number; conn: Conn; name: string; accountId: number | null; creator: boolean }

/** FG-28's guest id (OT.R55): negative (as central's `guestId.ts` `isGuestId`). */
const isGuestId = (accountId: number): boolean => Number.isInteger(accountId) && accountId < 0;

/** One forge lobby's driver: its room, its pre-match, its seats. */
export class ForgeGame {
  private readonly pre = new PreMatch(-1);
  /** The seats by their lobby key (the pre-match's key): an account's kept across its takeover, a guest's its socket's. */
  private readonly seats = new Map<number, SeatEntry>();
  /** ROUND-CHAT: each seat's lines in the window by its lobby key (`ROUND_CHAT_RATE_ADAPTATION`, an adaptation), for `chatLine`. */
  private readonly chatRate = new ChatRateLimit<number>();
  /** An account seat's room token -> its key (a second socket of the account is the same seat). */
  private readonly tokens = new Map<string, number>();
  private nextKey = 1;
  /** FG.R21's lobby seats named so far (no accounts given). */
  private guests = 0;
  /** The key holding the host's star, or null before the host's hello. */
  private hostSeat: number | null = null;
  /**
   * The review's re-check: a placed lobby's hand-on waiting on central (`hostLeft`'s report sent, `handTo` to come): the
   * report as it was sent (the seats then: F1 of the redesign's review), and the seats that would have taken the star by
   * their ticket or account meanwhile (`blocked`, in seating order: F2), given it by the local rule if central answers none.
   */
  private deciding: { left: ForgeHostLeft; blocked: { key: number; host: boolean; hostAccount: boolean }[] } | null = null;
  /** The hand-ons numbered so far, and the last one answered (consumed: applied, none, or its pick gone). */
  private handSeq = 0;
  private handed = 0;
  /**
   * The last re-check (a placed lobby's): its lock as central pushed it -- its `rev`, whether locked, its `epoch` -- the
   * accounts seated when this epoch's lock came (`seated`, its answer's) and (the re-check's F5) every account seated at
   * any lock (`seatedEver`: admitted for the lobby's life, as local admission is).
   */
  private lockState: { rev: number; locked: boolean; epoch: number; seated: number[]; seatedEver: Set<number> } =
    { rev: 0, locked: false, epoch: 0, seated: [], seatedEver: new Set() };
  /** The last re-check: each kick judged, by central's number -- a number asked again is answered as judged. */
  private readonly judged = new Map<number, { answer: 'ok' | 'seat' | 'self'; account: number | null }>();
  private activeAt: number;
  private emptySince: number | null;
  private theRoom: Room | null = null;

  /** `created`: the lobby's create, from which a lobby never joined counts as empty and idle. */
  constructor(private readonly hooks: ForgeGameHooks, private readonly settings: LayoutSettings, created: number) {
    this.activeAt = created;
    this.emptySince = created;
  }

  /** The room composed for the lobby (`MatchServer.makeForgeRoom`), its options this driver's (`roomOptions`). */
  attach(room: Room): void { this.theRoom = room; }

  get room(): Room {
    if (!this.theRoom) throw new Error('forge game: no room yet');
    return this.theRoom;
  }

  /** The pre-match's launch (the summary's `inMatch`). */
  get launched(): boolean { return this.pre.launched; }

  /** The accounts seated now (FG-48a: admitted at a change of the password). */
  seatedAccounts(): number[] {
    return [...this.seats.values()].flatMap((s) => (s.accountId !== null ? [s.accountId] : []));
  }

  /** Something done in the lobby (FG-48a: a change of its password): its idle clock restarted. */
  markActive(): void { this.activeAt = this.hooks.now(); }

  /** The pre-match's state, the seats the room holds, by their room ids. */
  state(): ForgeGameState {
    const view = this.pre.view(this.hooks.now());
    const roomIds = new Map([...this.seats.values()].map((s) => [s.key, s.roomId]));
    return {
      seats: view.seats.filter((s) => roomIds.has(s.accountId)).map((s) => ({ id: roomIds.get(s.accountId)!, name: s.name, team: s.team, ready: s.ready, host: s.host })),
      countdown: view.countdown, launched: view.launched,
    };
  }

  /** The lobby empty past `graceMs` (a lobby never joined counts from its create). */
  emptyPast(now: number, graceMs: number): boolean {
    return this.seats.size === 0 && this.emptySince !== null && now - this.emptySince >= graceMs;
  }

  /** The lobby unlaunched with nothing done for `idleMs`. */
  idlePast(now: number, idleMs: number): boolean {
    return !this.pre.launched && !this.room.launched && now - this.activeAt >= idleMs;
  }

  /**
   * A hello's seat, once the registry has checked it (`ForgeLobbies.join`): an account's under its name and room token,
   * a ticketless seat under the lobby's next `Guest-<n>`.
   */
  seat(who: ForgeSeating): GameSeat {
    let key: number, name: string, session: string | undefined;
    if (who.account) {
      name = who.account.name;
      session = who.account.session;
      key = this.tokens.get(session) ?? this.nextKey++;
      this.tokens.set(session, key);
    } else {
      name = this.guestName();
      key = this.nextKey++;
    }
    return this.seatFor(key, name, session, who.host, who.watch, who.account?.accountId ?? null, who.hostAccount);
  }

  /**
   * FG-48c: the host's LEAVE -- the lobby handed to its successor (true; every seat told), or false with none to take it
   * (the registry then closes the lobby).
   */
  leaveHost(): boolean {
    const next = this.successor(this.hostSeat);
    if (!next) return false;
    this.handOn(next, 'leave');
    this.tell();
    return true;
  }

  /**
   * The review's re-check (a placed lobby's, `hostLeft` present): its host's LEAVE -- the star cleared, every seat told,
   * the seats reported for central's choice (`hostLeft`), answered by `handTo`.
   */
  vacateHost(): void {
    // the whole row's N3: a LEAVE crossing a hand-on already pending (its host gone first) replaces nothing -- that hand-on
    // stands, as the local one did at once; its report is sent again (the LEAVE's wait reads it)
    if (this.deciding) { this.hooks.hostLeft!(this.deciding.left); return; }
    const leaving = this.hostSeat === null ? null : this.seats.get(this.hostSeat)?.roomId ?? null;
    this.vacate('leave', leaving);
  }

  /**
   * The review's re-check: central's answer to a placed lobby's hand-on -- the chosen seat by its room id and its account,
   * or none (null): the star no one's, as the local lobby's after its host's socket goes with none, and (the redesign's
   * review F2) a host seat seated meanwhile takes it now by the local rule. An answer to another hand-on than the pending
   * one, or with none pending, is ignored (F5). Applied only while the chosen seat sits; gone (its leave crossed the
   * answer, or an outage held the answer back), the lobby goes on as the local one would have -- handed to it (F4: the
   * registry's half told for its account), then its leave: the creator's mark gone, that seat the leaving one -- and the
   * seats are reported again under a new number (false).
   */
  handTo(answer: ForgeHandOnAnswer): boolean {
    const d = this.deciding;
    if (!d || answer.seq !== d.left.seq) return true;
    this.handed = answer.seq;
    if (answer.seat === null) {
      this.deciding = null;
      for (const b of d.blocked) {                                 // F2: the local seated rule, in the seats' order
        if (!this.seats.has(b.key)) continue;
        const starFree = this.hostSeat === null || !this.seats.has(this.hostSeat);
        if (b.host || (b.hostAccount && starFree)) { this.pre.setHost(b.key); this.hostSeat = b.key; }
      }
      if (this.hostSeat !== null) this.tell();
      return true;
    }
    // a hand-on was made: the host ticket is dead, so a seat it seated meanwhile is refused as the local hello is
    this.refuseTickets(d.blocked);
    const entry = [...this.seats.values()].find((s) => s.roomId === answer.seat);
    if (!entry || entry.accountId === null) {
      const name = d.left.seats.find((s) => s.id === answer.seat)?.name ?? '';
      if (answer.account !== null) this.hooks.handedOn(answer.account, name);   // F4: handed to it, then its leave
      for (const s of this.seats.values()) s.creator = false;
      this.vacate('left', answer.seat);
      return false;
    }
    this.deciding = null;
    this.handOn(entry, d.left.why);
    this.tell();
    return true;
  }

  /**
   * The residual folded (the coordinator's word): the seats the host ticket seated while a hand-on was pending, refused
   * once a hand-on is made -- dropped from the lobby at once (never a successor) and closed with the local hello's
   * refusal of a dead ticket (`FORGE_NOT_THE_HOST_CLOSE`); the server's close of the socket then leaves the room.
   */
  private refuseTickets(blocked: readonly { key: number; host: boolean }[]): void {
    for (const b of blocked) {
      const entry = b.host ? this.seats.get(b.key) : undefined;
      if (!entry) continue;
      this.seats.delete(b.key);
      this.act(this.pre.unseat(b.key));
      entry.conn.close(FORGE_NOT_THE_HOST_CLOSE.code, FORGE_NOT_THE_HOST_CLOSE.reason);
    }
    if (this.seats.size === 0) this.emptySince = this.hooks.now();
  }

  /** The review's re-check: the hand-on a placed lobby waits on central for, as it was reported (a host's status says it), or null. */
  pendingHandOn(): ForgeHostLeft | null {
    return this.deciding?.left ?? null;
  }

  /** The redesign's review F3: the last hand-on number answered (0: none yet) -- a host's status says it, so central lets its choice go. */
  handOnsDone(): number {
    return this.handed;
  }

  private vacate(why: 'leave' | 'left', except: number | null): void {
    const left: ForgeHostLeft = {
      seq: ++this.handSeq, why, except,
      seats: [...this.seats.values()].map((s) => ({ id: s.roomId, account: s.accountId, name: s.name, creator: s.creator, player: this.pre.isPlayer(s.key) })),
    };
    this.deciding = { left, blocked: [] };
    this.hostSeat = null;
    this.pre.setHost(-1);                                          // no seat holds the star (the pre-match's host, none)
    this.activeAt = this.hooks.now();
    this.tell();
    this.hooks.hostLeft!(left);
  }

  /** The lobby closed (the registry's `close`): every seat told `FORGE_LOBBY_CLOSED`. */
  closeSeats(): void {
    for (const s of this.seats.values()) s.conn.close(FORGE_LOBBY_CLOSED.code, FORGE_LOBBY_CLOSED.reason);
  }

  /**
   * SA-7i P5: each seat as a host reports it for central's kick -- its room id, its account (null ticketless), whether the
   * host ticket seated it, whether it holds the star -- in the seats' order.
   */
  seatsInfo(): { id: number; account: number | null; creator: boolean; hostSeat: boolean }[] {
    return [...this.seats.values()].map((s) => ({ id: s.roomId, account: s.accountId, creator: s.creator, hostSeat: s.key === this.hostSeat }));
  }

  /** The seat the room names `roomId`, as the registry's kick reads it, or null. */
  findSeat(roomId: number): ForgeSeatInfo | null {
    const entry = [...this.seats.values()].find((s) => s.roomId === roomId) ?? null;
    return entry ? { accountId: entry.accountId, creator: entry.creator, hostSeat: entry.key === this.hostSeat } : null;
  }

  /**
   * FG-48b: the seat `roomId` kicked (the registry has barred its account): its socket closed with `FORGE_LOBBY_KICKED`.
   * The whole row's N1: `accountId`, when given (central's kick of a placed lobby, by a report that may be older than the
   * seats), the seat is closed only while it is that account's -- a room id freed and taken since names another seat.
   */
  kick(roomId: number, accountId?: number | null): void {
    const entry = [...this.seats.values()].find((s) => s.roomId === roomId);
    if (!entry || (accountId !== undefined && accountId !== null && entry.accountId !== accountId)) return;
    this.activeAt = this.hooks.now();
    entry.conn.close(FORGE_LOBBY_KICKED.code, FORGE_LOBBY_KICKED.reason);
  }

  /**
   * The last review's F2: central's kick of a placed lobby's seat, judged here as the local registry judges it
   * (`ForgeLobbies.kick`): no such seat; the host's own -- the creator's, the star's, or an account central counts as the
   * host's (`own`: the lobby's host account, the asker's) -- `self`; else closed 4030 (`ok`) and its account answered, for
   * its bar.
   */
  judgeKick(req: number, roomId: number, account: number | null, own: readonly number[]): { answer: 'ok' | 'seat' | 'self'; account: number | null } {
    const before = this.judged.get(req);                            // the last re-check: asked again, answered as judged
    if (before) return before;
    const entry = [...this.seats.values()].find((s) => s.roomId === roomId);
    let out: { answer: 'ok' | 'seat' | 'self'; account: number | null };
    // the re-check's F1/F2: the seat still held by the account the page meant, or it is gone (as a gone seat locally)
    if (!entry || (account !== null && entry.accountId !== account)) out = { answer: 'seat', account: null };
    else if (entry.creator || entry.key === this.hostSeat || (entry.accountId !== null && own.includes(entry.accountId))) out = { answer: 'self', account: entry.accountId };
    else { this.kick(roomId); out = { answer: 'ok', account: entry.accountId }; }
    this.judged.set(req, out);
    if (this.judged.size > FORGE_JUDGED_MAX) this.judged.delete(this.judged.keys().next().value!);   // F6: the oldest let go
    return out;
  }

  /**
   * The last re-check: central's lock, pushed whole -- applied only when its `rev` is newer. A new epoch (a lock, or a
   * password changed: FG-48a admits the seats at each change) records the accounts seated now; its answer is always the
   * current rev and the accounts seated at its lock (central admits exactly those: "a seat already in is never shut out by
   * its host's lock").
   */
  lock(state: { rev: number; locked: boolean; epoch: number }): { rev: number; seated: number[] } {
    const l = this.lockState;
    if (state.rev > l.rev) {
      if (state.locked && (!l.locked || state.epoch !== l.epoch)) {
        l.seated = this.seatedAccounts();
        for (const a of l.seated) l.seatedEver.add(a);              // F5: admitted for the lobby's life, every lock's
      }
      if (!state.locked) l.seated = [];
      l.rev = state.rev;
      l.locked = state.locked;
      l.epoch = state.epoch;
    }
    return { rev: l.rev, seated: [...l.seated] };
  }

  /**
   * The last re-check: whether a hello by `accountId` (its token of lock `epoch`, `admitted` by central at its signing) is
   * seated -- open, or the host's own seat, or an account central admitted (the token says so: the re-check's F4) or seated
   * at any lock (F5), or a token of the current epoch (signed under this lock: past central's password gate). Else refused
   * `FORGE_LOBBY_LOCKED`, as the local hello is. No clock is compared.
   */
  admits(accountId: number, epoch: number, admitted: boolean, host: boolean): boolean {
    const l = this.lockState;
    return !l.locked || host || admitted || l.seatedEver.has(accountId) || epoch === l.epoch;
  }

  /**
   * The whole row's N1: central's kick of an account -- every seat it holds closed with `FORGE_LOBBY_KICKED` (a seat back
   * under a new room id since the report central read), its bar the caller's.
   */
  kickAccount(accountId: number): void {
    for (const entry of [...this.seats.values()]) {
      if (entry.accountId !== accountId) continue;
      this.activeAt = this.hooks.now();
      entry.conn.close(FORGE_LOBBY_KICKED.code, FORGE_LOBBY_KICKED.reason);
    }
  }

  /**
   * LATER 1684, a timeout removes a forge-lobby seat (seat-controller-q's ruling, 2026-11-29, applying the owner's answer
   * "Also remove them"; an operations adaptation, no original): every seat the account holds closed with
   * `SEAT_FREED_CLOSE` (4008, central freed the seat -- not the host's kick: no bar is the caller's or this driver's).
   */
  freeAccount(accountId: number): void {
    for (const entry of [...this.seats.values()]) {
      if (entry.accountId !== accountId) continue;
      this.activeAt = this.hooks.now();
      entry.conn.close(SEAT_FREED_CLOSE.code, SEAT_FREED_CLOSE.reason);
    }
  }

  /** FG.R21: `Guest-<n>`, the lobby's next n not held by a seat's name now. */
  private guestName(): string {
    const held = new Set([...this.seats.values()].map((s) => s.name));
    let name: string;
    do name = `${GUEST_PREFIX}${++this.guests}`; while (held.has(name));
    return name;
  }

  /**
   * The room's options (FG.R18, FG.R20): the game's rooms' own (`bridge.ts` `roomOptions`: classic, held for the
   * lobby's launch, the names the server's, the load barrier) with the layout's settings -- the rounds, the round's
   * length, friendly fire, the players -- and above the original's 16 (`MAX_PLAYERS`) a team size of half of them
   * (FG-29's `teamSize`, the forge's rooms only); at 16 or fewer none, the game's own 8 a side. No `handOver`, no
   * `onRoundOver`, no `recorder`: an uncounted room (FG.R20, FG.R21).
   *
   * FN-1a (simulation track; research 424): the settings' room options are the page's own Play room's, by the one
   * mapping (`viewer/src/forge/settings.ts` `roomOptionsOf`) -- the players, the rounds, the round's length, friendly fire,
   * and CREATE GAME's EQlimit (`RoomOptions.eqLimit`, GameStats byte 5, `FUN_002f7c40` D:L196732-196733; research 362
   * section 2) and RESPAWN row (`rules: 'respawn'`, research 348 section 1) when set. Classic when the layout leaves
   * RESPAWN off. The rounds and round time are the settings' own (the page's `respawnSetting` moved them to the respawn
   * screen's 1 round and 1200 s when the author left the classic ones): the room applies what it is sent.
   */
  roomOptions(): Partial<RoomOptions> {
    const s = this.settings;
    return {
      rules: 'classic', heldLaunch: true, fixedNames: true,
      // SEAT_CLAIM_ADAPTATION (a fresh review's finding, 2026-11-25): a forge lobby takes no watcher's claim -- its seats
      // are its pre-match's (the author's lobby); a freed one goes to the next in line (`onPromoted`)
      seatClaims: () => false,
      ...roomOptionsOf(s),
      ...(s.players > MAX_PLAYERS ? { teamSize: s.players / 2 } : {}),   // FG-29: `players` is even (FG.R18's bound)
      loadBarrierS: LOAD_BARRIER_TIMEOUT_PLACEHOLDER,
      onLoadHold: () => { this.launchedNow(); },
      // A seat the room's queue made a player (a joiner past the players, once a player's seat frees): its side in the
      // pre-match, as the game's own lobby has it (`game.ts`, `bridge.ts`), or it stays a spectator there who can ready
      // nothing. No start is decided here: this runs inside the room's own leave, before the leaver's pre-match seat is freed.
      onPromoted: (seat, team) => {
        if (!this.hooks.live()) return;
        const entry = [...this.seats.values()].find((s) => s.roomId === seat);
        if (!entry || !this.pre.has(entry.key)) return;
        this.pre.setTeam(entry.key, team);
        this.activeAt = this.hooks.now();
        this.tell();
      },
      onRoundStart: (round) => { if (round === 1) this.launchedNow(); },
      // The room abandoned its match (a side left empty): back to the lobby, READY again -- as the briefing room's game
      // (`matchAbandoned`): OT.R129 holds here too (H460, the owner 2026-11-15), `LOBBY_AFTER_MATCH_FREE_OWNER`'s free
      // lobby -- no host READY or START gate, no READY or SWITCH SIDES repeat -- until the next launch.
      onAbandon: () => {
        if (!this.pre.launched || !this.hooks.live()) return;
        this.pre.matchAbandoned(this.hooks.now());
        this.activeAt = this.hooks.now();
        this.tell();
      },
      // ONL-20b's return: a full game's end in this held room (`room.ts` `returnToLobby`) -- back to the lobby as the
      // briefing room's game (`matchReturned`): not launched, every seat not ready, the sides kept, and OT.R129's free lobby
      // (H460, the owner 2026-11-15; `LOBBY_AFTER_MATCH_FREE_OWNER`) until the next launch. Its swap index and swap hold
      // never bite here: the Forge's `PreMatch` is affiliation 0 (`new PreMatch(-1)`, :163, takes the constructor's default,
      // `gameLobby.ts` :384, and nothing sets it after), never 4.
      onMatchReturn: () => {
        if (!this.pre.launched || !this.hooks.live()) return;
        this.pre.matchReturned(this.hooks.now());
        this.activeAt = this.hooks.now();
        this.tell();
      },
    };
  }

  private launchedNow(): void {
    if (this.pre.launched || !this.hooks.live()) return;
    this.pre.markLaunched();
    this.tell();
  }

  private seatFor(key: number, name: string, session: string | undefined, host: boolean, watch: boolean, accountId: number | null, hostAccount = false): GameSeat {
    let entry: SeatEntry | null = null;
    let gone = false;
    const room = this.room;
    return {
      room, name, host, watch, ...(session !== undefined ? { session } : {}),
      seated: (roomId, conn) => {
        if (!this.hooks.live()) { conn.close(FORGE_LOBBY_CLOSED.code, FORGE_LOBBY_CLOSED.reason); return; }
        const older = this.seats.get(key);
        entry = { key, roomId, conn, name, accountId, creator: host };
        this.seats.set(key, entry);
        const team = room.lobby.member(roomId)?.team ?? null;
        if (older && this.pre.has(key)) this.pre.setTeam(key, team);
        else this.pre.seat(key, name, team, this.hooks.now());
        // FG-48c: the host's account takes the star back only when no seat holds it (`join`'s `hostAccount`).
        const starFree = this.hostSeat === null || this.hostSeat === key || !this.seats.has(this.hostSeat);
        // the review's re-check: while central decides a placed lobby's hand-on, no seat takes the star (F2: kept, in order)
        if (this.deciding && (host || hostAccount)) this.deciding.blocked.push({ key, host, hostAccount });
        else if (host || (hostAccount && starFree)) { this.pre.setHost(key); this.hostSeat = key; }
        // A takeover: the room handed the older socket's seat over and closed it; one it still holds is closed here.
        if (older && older.conn !== conn && room.connOf(older.roomId) === older.conn) older.conn.close(SEAT_FREED_CLOSE.code, SEAT_FREED_CLOSE.reason);
        this.emptySince = null;
        this.activeAt = this.hooks.now();
        this.tell();
      },
      left: () => {
        if (gone) return;
        gone = true;
        if (!entry || this.seats.get(key) !== entry || !this.hooks.live()) return;
        this.seats.delete(key);
        this.leave(key, entry.roomId);
      },
      text: (ev) => {
        if (!entry || this.seats.get(key) !== entry || !this.hooks.live()) return false;
        if (ev.type === 'chat') { this.chatLine(entry, ev.text, ev.team === true); return true; }
        if (ev.type !== 'lobbyReady' && ev.type !== 'switchTeams' && ev.type !== 'launch') return false;
        this.request(entry, ev.type);
        return true;
      },
    };
  }

  /**
   * A seat's socket gone: its pre-match seat freed; the lobby's empty clock. FG-48c: the host's seat freed hands the lobby
   * on (`handOn`, the star with it) to its successor; with none, nothing is handed and the star is no one's until the
   * host comes back (its ticket, or its account).
   */
  private leave(key: number, roomId: number): void {
    this.act(this.pre.unseat(key));
    if (this.hostSeat === key && this.hooks.hostLeft) {
      this.vacate('left', roomId);                                 // the review's re-check: central chooses (`vacate` tells)
      if (this.seats.size === 0) this.emptySince = this.hooks.now();
      return;
    }
    if (this.hostSeat === key) {
      const next = this.successor(key);
      if (next) this.handOn(next, 'left');
      else this.hostSeat = null;
    }
    if (this.seats.size === 0) this.emptySince = this.hooks.now();
    this.activeAt = this.hooks.now();
    this.tell();
  }

  /**
   * FG-48c: whom the lobby goes to -- the pre-match star's order (`HOST_SUCCESSOR_READING`'s: the next player seat by
   * join order, `seats`' own), skipping `except` (the leaving host's seat), the creator's and the host account's own
   * seats, a ticketless seat (FG.R21: no bearer to prove itself by), and a seat whose account hosts another lobby (the
   * one-lobby-per-host index). Null: none to take it.
   *
   * The FG-48 batch review's F1: a seat whose account the host kicked (`barred`) is skipped too. `kick` closes its
   * socket and bars its account at once, but the seat stays in `seats` until its socket's close event comes (the ws
   * library waits up to 30 s for the peer); a LEAVE or the host's socket lost in that window never hands it the lobby.
   * Every kicked seat with an account is barred, and a kicked ticketless seat is skipped as any ticketless one, so the
   * bar is the whole of a kick in flight (no mark of its own is kept).
   *
   * F6 (the seat's ruling, 2026-10-16): a spectator -- signed in or not -- is passed over (`isPlayer`). One successor
   * serves both the pre-match's star and the lobby's host, and a spectator holds no star.
   */
  private successor(except: number | null): SeatEntry | null {
    // the one rule (`forgeSuccessor`), over the seats by their lobby keys
    const pick = forgeSuccessor(
      [...this.seats.values()].map((s) => ({ id: s.key, account: s.accountId, name: s.name, creator: s.creator, player: this.pre.isPlayer(s.key) })),
      except, this.hooks.barred, this.hooks.mayHost,
    );
    return pick ? this.seats.get(pick.id) ?? null : null;
  }

  /**
   * FG-48c: the host role handed to `next` whole -- the registry's half (`handedOn`: the host account, its bearer proving
   * it; the old host ticket dead; the one-lobby-per-host index moved; the account admitted), the creator's seat no longer
   * the host's, the pre-match's star on `next`'s seat (`PreMatch.setHost`, SVC-07b's own, as the star's hand-on uses it).
   * The caller tells the seats.
   */
  private handOn(next: SeatEntry, why: 'leave' | 'left'): void {
    const accountId = next.accountId!;
    this.hooks.handedOn(accountId, next.name);
    for (const s of this.seats.values()) s.creator = false;
    this.hostSeat = next.key;
    this.pre.setHost(next.key);
    this.activeAt = this.hooks.now();
    this.hooks.log({ level: 'info', msg: 'forge lobby handed on', id: this.hooks.id, why, guest: isGuestId(accountId) });
  }

  /** The bridge's `request`: the pre-match's answer, the room's launch from it, every seat told. */
  private request(entry: SeatEntry, kind: 'lobbyReady' | 'switchTeams' | 'launch'): void {
    const now = this.hooks.now();
    this.activeAt = now;
    let answer: PreMatchAnswer;
    if (kind === 'lobbyReady') answer = this.pre.ready(entry.key, now);
    else if (kind === 'launch') answer = this.pre.forceLaunch(entry.key, now);
    else {
      answer = this.pre.switchTeams(entry.key, now);
      if (answer.ok) {
        const team = this.room.switchTeam(entry.roomId);
        if (team) this.pre.setTeam(entry.key, team);
        else answer = { ok: false, reason: 'sides', action: null };
      }
    }
    this.act(answer.action);
    this.tell(answer.ok ? undefined : { conn: entry.conn, reason: answer.reason ?? 'refused' });
  }

  /** The bridge's `act`, with no stored records: the ARMORY's `loadout` in the waiting room is the room's own path. */
  private act(action: PreMatchAction): void {
    if (!action) return;
    const room = this.room;
    if (action.kind === 'cancel') { room.cancelLaunch(); return; }
    const seconds = action.kind === 'launch' ? 0 : action.seconds;
    const ok = room.launched ? room.launch(seconds) : room.launchStored(seconds, new Map());
    if (!ok) this.hooks.log({ level: 'warn', msg: 'forge launch refused', id: this.hooks.id });
  }

  /**
   * A seat's line (the bridge's `chatLine` without the services: no ignore list, no filter beyond the cut): cut as the
   * console sends it (`chatCut`), scoped by the sender's side (`gameChatScope`) and sent to the other seats it reaches.
   * ROUND-CHAT (V21.R15a; a browser adaptation beside OT.R48): in a round (`Room.chatState`) the seats reached are
   * `roundChatReaches`' by each seat's side and life, and the event carries the sender's `round`; outside one, the
   * original's scope as before. A seat over `ROUND_CHAT_RATE_ADAPTATION` has its line dropped silently.
   */
  private chatLine(entry: SeatEntry, text: unknown, team: boolean): void {
    if (typeof text !== 'string') return;
    if (entry.accountId !== null && this.hooks.muted?.(entry.accountId) === true) return;   // LATER 1684 F7: the mute gate, silently
    const message = chatCut(text);
    if (message === null) return;
    if (!this.chatRate.take(entry.key, this.hooks.now())) return;
    const room = this.room;
    const sideOf = (e: SeatEntry): GameChatSide => room.lobby.member(e.roomId)?.team ?? null;
    const scope = gameChatScope(team, sideOf(entry));
    const inRound = room.chatInRound();   // review F5: the room's round, never the sender's membership (fails closed)
    const seatOf = (e: SeatEntry): RoundChatSeat => ({ side: sideOf(e), alive: room.chatState(e.roomId)?.alive === true });
    const sender = seatOf(entry);
    const reaches = (e: SeatEntry): boolean => inRound ? roundChatReaches(sender, team, seatOf(e)) : gameChatReaches(scope, sideOf(e));
    const event: Extract<ServerEvent, { type: 'chat' }> = {
      type: 'chat', sender: entry.roomId, name: entry.name, text: message, ...(scope !== GAME_CHAT_SCOPE.all ? { team: true as const } : {}),
      ...(inRound ? { round: { side: sender.side, dead: sender.side === null || !sender.alive } } : {}),
    };
    const wire = JSON.stringify(event);
    for (const e of this.seats.values()) if (e !== entry && reaches(e)) e.conn.send(wire);
    if (inRound) entry.conn.send(wire);   // RC (V21.R15a): a round line back to its sender, as the server judged it
    this.activeAt = this.hooks.now();
  }

  /** The bridge's `tell`: every seat the lobby's state (`gameLobby`), a refused request's reason to its requester only. */
  private tell(refused?: { conn: Conn; reason: string }): void {
    const view: PreMatchView = this.pre.view(this.hooks.now());
    const roomIds = new Map([...this.seats.values()].map((s) => [s.key, s.roomId]));
    const event: Extract<ServerEvent, { type: 'gameLobby' }> = {
      type: 'gameLobby', countdown: view.countdown, launched: view.launched,
      seats: view.seats.filter((s) => roomIds.has(s.accountId))
        .map((s) => ({ id: roomIds.get(s.accountId)!, name: s.name, team: s.team, ready: s.ready, host: s.host, readyIn: s.readyIn })),
    };
    const text = JSON.stringify(event);
    for (const seat of this.seats.values()) seat.conn.send(seat.conn === refused?.conn ? JSON.stringify({ ...event, refused: refused.reason }) : text);
  }
}
