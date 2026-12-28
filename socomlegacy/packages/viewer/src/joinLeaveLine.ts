import type { Settings } from '@s2u/card';
import { pageSettings } from './pageStore';

/**
 * JOIN-LEAVE-LINE -- a BROWSER ADAPTATION (product track; no original; Mike's proposal, 2026-11-23, for the owner to
 * rule on at its pull request: "when someone joins the game or leaves the game it says"): the match page posts a line on
 * the main message window when a human player joins the game or leaves it -- "`<name>` has joined the game.",
 * "`<name>` has left the game." -- as the kill lines are posted there (`./netPage` `killLine`).
 *
 * **The original posts none.** Research 87 §14 lists what the game posts on the message window (a take's item name,
 * the equipment limit, the three death lines, the comm menu's and the taunts' "%s : %s") and holds no join or leave
 * line; at a leave the other consoles only clear the leaver's slot (`FUN_002bc530` D:L161111-161146; research 266
 * §8.10.5, its row on what the others see of a leave: the leave alone, with no line and no dialog); and the
 * disc's front-end string tables (UIMnLOC, UIMPXLOC, UIXLOC, HudCLOC, read through scene `readLocArchive`) hold no such
 * string. Not re-read for this: the ELF's own strings (no decompilation on the host that wrote this) -- the claim
 * rests on research 87's inventory. So the line changes nothing the game does: it is the page's notice, in the
 * window's own colour and scale, wrapped as every line of the window is (research 87 §14.1).
 *
 * **Why "the game" and not "the room".** The room tells a page `joined` when a seat starts to play and `left` when it
 * stops (match `src/room.ts` `broadcastChanges`): a watcher promoted from the queue is a `joined`, a player moved out to
 * the queue for idling is a `left` while he still watches. "The game" is true of both; and in the original's own words
 * a match is a game (UIMnLOC 539 "YOU HAVE BEEN KICKED FROM THIS GAME", 528 "All players left the game ...") where
 * "room" is the lobby's (795 "JOINING ROOM.", 804 "Cannot join room. ...").
 *
 * **Who is named.** Human players other than the page's own: a CPU player's seat comes and goes with the humans' (the
 * room marks it `bot`), and the page's own join is its welcome. The players a welcome lists were there already: no
 * line. A reconnect the room resumes (OT.R59: an account's living body back inside its window) keeps its seat and its
 * id and tells nobody, so it posts nothing either. One it takes over instead -- a seat dead or a ghost at its drop, a
 * guest's, or one back after the body's window -- seats the same player afresh under the new connection's id: `left` of
 * the old id, then `joined` of the new one carrying `from`, the old id (`Room.takeOver` -> `Lobby.rekey`), a pair that
 * posts nothing (below). A leave the page itself tells the room (`bye`: a reload, a closed tab) is the room's leave at once,
 * and the page back is a fresh join: a leave, then a join.
 *
 * **Only a join into a match that has begun.** Mike, 2026-11-23: "if people are already in the game when match starts
 * it shouldnt say they joined ONLY people who join after the game started". So a join posts only while the match is on
 * (`matchOn`, the page's reading of what the room tells it: `./netPage`): the players who load in at a launch, and
 * those seated while the room still waits for its sides or its countdown, are the game's own and get no line. It is
 * the line the room itself draws for its records (`JOIN_IN_PROGRESS_MARK_READING`, match `src/room.ts` `seat`: in
 * progress once the room has left `waiting`). A leave posts whenever it happens.
 *
 * **Only a player who is in the game** (JOIN-LINE-IN-GAME; the developer's report, 2026-12-08: "it shouldnt say
 * someone JOINED the game if they are not in the game. It seems to do that if they are in the lobby part"). A late
 * joiner's page says hello from the game's lobby, and the room seats it there -- its `joined` comes then, before his
 * READY and his load (`Player.awaitingLoad`, LATER 85; the room's score rows carry the same mark, SCOREBOARD-LATE-SEAT).
 * The room marks such a `joined` (`awaitingLoad`, additive), and its line waits for the seat's load: the first score
 * that lists the seat unmarked posts it, while the match is on (`score`). A seat that leaves before its load was never
 * in the game: no join line and no leave line -- and the same for a seat the welcome listed still marked. A `joined`
 * with no mark (a watcher seated from the queue, already loaded; an older room) posts at once, as before. A takeover
 * while loading (the review of #1057, fix before landing 1) is the room's `left` of the old id, then its `joined` of
 * the new one `from` it (`Lobby.rekey`): the `left` of a seat not in the game holds that seat for `reseatHoldS`, and the
 * takeover's `joined` hands it on to the new id, under that `joined`'s own name (the takeover may rename the seat,
 * `Lobby.renameIfFree`: the review of land-1057) -- its line still at the load; not taken over in the wait, it is gone.
 * A seat renamed while it waits (the room's `renamed`, told the lines by the page) is named at the load by its new name.
 * A `joined` with no mark of a seat the page already holds, under the same name, while it is not in the game repeats
 * that seat, not its load (fix before landing 2): a replay tells the recording's roster record, written by the room
 * after the marked `joined`, as its own `joined`, unmarked (`./replay/replayClient` `rosterTo`). The score still decides.
 *
 * **A seat moved is no leave and no join.** SWITCH TEAMS, the swap queue's trade and "Alternate teams" seat a player
 * afresh on the other side and tell the others `left`, then `joined`, for the same id (match `src/room.ts`
 * `switchTeam`, `tradeTeams`, `swapSides`; the last two send every `left` before the first `joined`). The two are sent
 * together but are two messages, so a leave's line waits `reseatHoldS` of the page's frames for a `joined` of the same
 * id under the same name: that pair posts nothing. The room hands a freed id to the next seat, so a `joined` of that id
 * under another name -- or a CPU player's -- inside the wait is another seat: the leave posts then, before it. A
 * reconnect's takeover is the same pair under two ids (`Lobby.rekey`), and the room says so: its `joined` carries
 * `from`, the old id (an additive field of this adaptation, match `src/room.ts` `broadcastChanges`). A `joined` with
 * `from` closes the held leave of that id and posts nothing, whatever the names (the takeover may take the new hello's
 * name, `Lobby.renameIfFree`); with no leave held (already posted) it posts nothing either -- the player never left.
 * The takeover is told by the room, never guessed by the name (the review of #967): a name freed by a leave may be
 * taken by another player on another id inside the wait, a real leave and a real join. An older room sends no `from`,
 * and its takeover reads as what it told: a leave after the wait, and a join (Mike's playtest, 2026-11-28: a dropped
 * player back within seconds read "has joined the game." at once and "has left the game." after the wait).
 *
 * **A setting of this browser, ON by default** (PRS-888, the carry of PR #888; modelled on `./rangeReadout`). The
 * original posts no such line (research 87 §14; research 266 §8.10.5, `MATCH_ABORT_OTHERS_READING`: the others see the
 * leave only), so Off is the game's own behaviour; ON is the owner's ruling (the batch tracker's card D7,
 * 2026-11-24 08:13Z: "Yes, on by default") -- a playtest preference he ruled, the player's to turn off at Options >
 * Display > This browser > Join/leave lines (`JOIN_LEAVE_LINE_KEY`). With it off the page posts no join and no leave
 * line. Read once at a match's mount into the net page's deps (`./netPage` `joinLeaveLines`), as the Range readout is
 * (`./matchMount`, and `./main` for the test room).
 */
export const JOIN_LEAVE_LINE_ADAPTATION = {
  /** The join's line; `%s` the name the room gave. */
  joined: '%s has joined the game.',
  /** The leave's line; `%s` the name the page held for the seat. */
  left: '%s has left the game.',
  /**
   * How long a leave's line waits for the same seat's `joined` (or, a reconnect's takeover, a `joined` `from` it), in
   * seconds of the page's frames: long against the gap
   * between two messages the room sends together, short enough that a leave reads as posted at once.
   */
  reseatHoldS: 0.5,
  /**
   * The most one frame runs off a wait: a quarter of it, so a wait outlasts any single long frame -- a hitch between
   * the room's `left` and its `joined` must not post the pair as a leave and a join.
   */
  frameCapS: 0.125,
} as const;

export const JOIN_LEAVE_LINE_KEY = 's2u.viewer.joinLeaveLine';
export type JoinLeaveLine = 'off' | 'on';
/** The values in the launcher row's order (Display > This browser > Join/leave lines). */
export const JOIN_LEAVE_LINE_VALUES: readonly JoinLeaveLine[] = ['off', 'on'];
export const JOIN_LEAVE_LINE_WORDS: Readonly<Record<JoinLeaveLine, string>> = { off: 'Off', on: 'On' };
/** Unset: On -- the owner's ruling D7 (2026-11-24 08:13Z); the original posts no such line, so Off is the game's own (`JOIN_LEAVE_LINE_ADAPTATION`'s doc). A browser adaptation. */
export const JOIN_LEAVE_LINE_DEFAULT_ADAPTATION: JoinLeaveLine = 'on';   // the owner's D7 (2026-11-24 08:13Z)

/** The value this browser keeps; unset or unknown, the default. */
export function readJoinLeaveLine(settings: Settings = pageSettings): JoinLeaveLine {
  const v = settings.get(JOIN_LEAVE_LINE_KEY);
  return v === 'off' || v === 'on' ? v : JOIN_LEAVE_LINE_DEFAULT_ADAPTATION;
}

export function saveJoinLeaveLine(value: JoinLeaveLine, settings: Settings = pageSettings): void {
  settings.set(JOIN_LEAVE_LINE_KEY, value);
}

/** "`<name>` has joined the game." */
export const joinLine = (name: string): string => JOIN_LEAVE_LINE_ADAPTATION.joined.replace('%s', () => name);
/** "`<name>` has left the game." */
export const leaveLine = (name: string): string => JOIN_LEAVE_LINE_ADAPTATION.left.replace('%s', () => name);

/** A seat as the page knows it when the room says it joined or left. */
export interface JoinLeaveSeat {
  id: number;
  /** A join: the name the room gave. A leave: the name the page held ('' when it held none). */
  name: string;
  /** A CPU player's seat (the room's `bot` mark). */
  bot: boolean;
  /** The page's own seat. */
  self: boolean;
  /** Whether the page held this id as a seated player before the message (a join: under this same name). */
  seated: boolean;
  /** A join only: the seat's old id when the room says this join is its takeover (the `joined` event's `from`). */
  from?: number;
  /** A join only: the room's mark that the seat is not in the game yet (`joined`'s `awaitingLoad`: in the lobby or loading). */
  awaitingLoad?: boolean;
}

/** A score row as the lines read it (`ScoreRow`): the seat and the room's mark of a late seat not yet loaded. */
export interface JoinLeaveRow { id: number; awaitingLoad?: true }

/**
 * The join and leave lines of one page (`JOIN_LEAVE_LINE_ADAPTATION`): told each `joined` and `left` of the room and
 * each frame, it posts through `post`. It reads no clock: a leave's wait runs on the frames' own seconds.
 */
export class JoinLeaveLines {
  /** The leaves whose line waits for a `joined` of the same seat, by id, oldest first. */
  private readonly held = new Map<number, { name: string; waited: number }>();
  /**
   * JOIN-LINE-IN-GAME: the seats not in the game yet (seated from the game's lobby, not loaded), by id -- the name, and
   * whether a join line is owed at the load (`owed`: the join's own conditions; false for a seat the page learned of from
   * a score row alone).
   */
  private readonly notIn = new Map<number, { name: string; owed: boolean }>();
  /**
   * JOIN-LINE-IN-GAME (the review of #1057, fix before landing 1): the seats not in the game whose `left` has come, by
   * id, each kept `reseatHoldS` of the frames (`frame`) for the room's takeover, whose `joined` `from` it comes after its
   * `left` (`Lobby.rekey`) and hands it on. Neither keeping nor dropping one posts a line.
   */
  private readonly notInLeft = new Map<number, { name: string; owed: boolean; waited: number }>();

  constructor(private readonly post: (text: string) => void) {}

  /**
   * The room's `joined`: a line at once when the match is on (`matchOn`: its first round has started and its last has
   * not ended), unless it closes a held leave of the same seat (a seat moved) or is a takeover (`from`: the room's word,
   * whatever the names). Before the match no join posts.
   */
  joined(seat: JoinLeaveSeat, matchOn: boolean): void {
    const leave = this.held.get(seat.id);
    if (seat.from !== undefined) {
      // RECONNECT (Mike's playtest, 2026-11-28; the review of #967): the room's takeover -- the player never left. Its
      // held leave is closed unposted; a leave held for the new id itself is another seat's, freed: it did leave.
      this.held.delete(seat.from);
      // JOIN-LINE-IN-GAME: a seat not in the game, taken over -- its `left` came first (`Lobby.rekey`), or none came
      const lobby = this.notIn.get(seat.from) ?? this.notInLeft.get(seat.from);
      this.notInLeft.delete(seat.from);
      // ... handed on under the incoming seat's name: the takeover may rename it (`Lobby.renameIfFree`; the review of land-1057)
      if (lobby) { this.notIn.delete(seat.from); this.notIn.set(seat.id, { name: seat.name, owed: lobby.owed }); }
      if (seat.from !== seat.id && leave) { this.held.delete(seat.id); this.post(leaveLine(leave.name)); }
      return;
    }
    if (leave) {
      this.held.delete(seat.id);
      if (!seat.bot && !seat.self && leave.name === seat.name) return;   // the same player, seated afresh: a move
      this.post(leaveLine(leave.name));                                  // another seat on the freed id: he did leave
    }
    this.notInLeft.delete(seat.id);                                    // JOIN-LINE-IN-GAME: the freed id seated again, no takeover
    // JOIN-LINE-IN-GAME: the same seat told again with no mark (a replay's roster record, `rosterTo`) -- no load: held still
    const waiting = this.notIn.get(seat.id);
    if (waiting && seat.awaitingLoad !== true && !leave && seat.seated && waiting.name === seat.name) return;
    const owed = matchOn && !seat.bot && !seat.self && !seat.seated && seat.name !== '';
    // JOIN-LINE-IN-GAME: seated from the game's lobby, not in the game yet -- the line at its load (`score`).
    if (seat.awaitingLoad === true) { this.notIn.set(seat.id, { name: seat.name, owed }); return; }
    this.notIn.delete(seat.id);
    if (owed) this.post(joinLine(seat.name));
  }

  /**
   * JOIN-LINE-IN-GAME: the room's score rows (`ServerEvent` `score`). A row marked `awaitingLoad` is a seat not in the
   * game (one the welcome listed too: its leave then posts nothing); a seat held by its marked `joined` and listed
   * unmarked has loaded -- its join line now, while the match is on.
   */
  score(rows: readonly JoinLeaveRow[], matchOn: boolean): void {
    for (const r of rows) if (r.awaitingLoad === true && !this.notIn.has(r.id)) this.notIn.set(r.id, { name: '', owed: false });
    if (this.notIn.size === 0) return;
    for (const r of rows) {
      const seat = r.awaitingLoad === true ? undefined : this.notIn.get(r.id);
      if (!seat) continue;
      this.notIn.delete(r.id);
      if (seat.owed && matchOn) this.post(joinLine(seat.name));
    }
  }

  /**
   * JOIN-LINE-IN-GAME (the review of land-1057): the room's `renamed`. A seat not in the game yet keeps its line for the
   * load under the name it has now; any other seat's rename changes nothing here. It posts nothing.
   */
  renamed(id: number, name: string): void {
    const waiting = this.notIn.get(id);
    if (waiting) waiting.name = name;
  }

  /** The room's `left`: a seated human's line is held for `reseatHoldS` (`frame`); any other `left` posts nothing. */
  left(seat: JoinLeaveSeat): void {
    // JOIN-LINE-IN-GAME: never in the game -- no line; kept for the wait, should the room's takeover follow (`joined`)
    const lobby = this.notIn.get(seat.id);
    if (lobby) { this.notIn.delete(seat.id); this.notInLeft.set(seat.id, { name: lobby.name, owed: lobby.owed, waited: 0 }); return; }
    if (seat.bot || seat.self || !seat.seated || seat.name === '') return;
    this.held.set(seat.id, { name: seat.name, waited: 0 });
  }

  /** One frame of `seconds`: each held leave waits it (at most `frameCapS` a frame) and posts once its wait is over. */
  frame(seconds: number): void {
    if (this.held.size === 0 && this.notInLeft.size === 0) return;
    const step = Math.min(Math.max(seconds, 0), JOIN_LEAVE_LINE_ADAPTATION.frameCapS);
    for (const [id, gone] of this.notInLeft) {                         // JOIN-LINE-IN-GAME: not taken over in the wait -- gone
      gone.waited += step;
      if (gone.waited >= JOIN_LEAVE_LINE_ADAPTATION.reseatHoldS) this.notInLeft.delete(id);
    }
    for (const [id, leave] of this.held) {
      leave.waited += step;
      if (leave.waited < JOIN_LEAVE_LINE_ADAPTATION.reseatHoldS) continue;
      this.held.delete(id);
      this.post(leaveLine(leave.name));
    }
  }

  /** A new welcome: its roster replaces the page's, so the held leaves (and the seats not in the game) are dropped unposted. */
  clear(): void { this.held.clear(); this.notIn.clear(); this.notInLeft.clear(); }   // JOIN-LINE-IN-GAME: the next score marks the lobby's seats again
}
