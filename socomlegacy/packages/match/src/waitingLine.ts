import type { Side } from './gameLobby';
import type { PendingMapRejoins } from './playlist';
import { LOBBY_PARK_MS_ADAPTATION, TOO_MANY_SPECTATORS, type Room } from './room';

/**
 * WAITING_LINE_ADAPTATION (HS-033; product track, a service adaptation with no original -- the original keeps a watcher a
 * spectator for good, research 314 R314.1, R314.7): who a place goes to. The values and the order are
 * the owner's to change; this list is the record of the order, read by nothing -- the code that keeps it is `Lobby.drain`.
 *
 * The order: a player with a place still owed to him; then the waiting line, in its order; then a player's queued side
 * change; then a newcomer. The times a place is owed: a dropped player's while his seat is held (`SEAT_HOLD_MS_ADAPTATION`
 * in the match, `LOBBY_PARK_MS_ADAPTATION` in the lobby and from a match's end), and 60 s over a map change, for a
 * player carried over and for a line member's rank alike (`MAP_REJOIN_MS_ADAPTATION`, the wait the rotation gives a page).
 * The launch waits for the players on their way back: 60 s for a page whose connection answered its close at the map
 * change, 30 s (`LOBBY_PARK_MS_ADAPTATION`) for a connection that does not answer (`answered`), and for a seat only held
 * then 30 s from the moment its line was lost, so nobody long gone is waited for (`launchWaitsOver`); the place is owed for the 60 s in both cases.
 */
export const WAITING_LINE_ADAPTATION = ['owed', 'line', 'side-change', 'newcomer'] as const;

/** HS-033: a game's waiting line over its map changes, as match `game.ts` and central `bridge.ts` both keep it. */
export class WaitingLine {
  /** The accounts in the old map's line, first to last. */
  private order: number[] = [];
  /** The accounts whose seat was held when the match ended, not back since: their pages still show the match. */
  private readonly lost = new Set<number>();
  /**
   * The accounts whose connection of the map before has not answered its close at the change -- a held seat's never does --
   * and who are not back since: that connection, and when the launch waits for them no longer (Infinity: told already).
   */
  private readonly unanswered = new Map<number, { conn: unknown; until: number }>();

  /** `pending`: the members on their way back, `seated` whether one is, `sides` each member's side by the pre-match. */
  constructor(private readonly pending: PendingMapRejoins, private readonly seated: (account: number) => boolean,
    private readonly sides: () => readonly { accountId: number; team: Side | null; name: string }[]) {}

  /**
   * The old room's line kept at the rotation (a place held for a claim ahead of the rest); a clan game's sides are its own,
   * none. `seats`: everybody's seat of that room, each connection about to be closed (`unanswered`), or lost at `lostAt`.
   */
  keep(room: Room, accountOf: (seat: number) => number | null, clan: boolean, now: number, seats: ReadonlyMap<number, { readonly conn: unknown; readonly lostAt?: number }>): void {
    this.unanswered.clear();
    for (const [account, { conn, lostAt }] of seats) this.unanswered.set(account, { conn, until: (lostAt ?? now) + LOBBY_PARK_MS_ADAPTATION });
    this.order = clan ? [] : room.lobby.spectators().filter((m) => room.lobby.reserved(m.id) || room.lobby.queuePosition(m.id) > 0)
      .map((m) => accountOf(m.id)).filter((a): a is number => a !== null);
  }

  /**
   * `GameSeat.answered`: the other end answered the close of `conn`. A living browser does so at once, while it loads or is
   * hidden too; a dead line never does. That page is on its way back, and has heard the match before end. By the
   * connection, so an older one's answer counts for nothing. Where something between the server and the page answers in the
   * page's place, the launch waits the 60 s.
   */
  answered(account: number, conn: unknown): void { if (this.unanswered.get(account)?.conn === conn) this.unanswered.delete(account); }

  /** Asked by the services' sweep: the players still on their way back whose launch wait (`unanswered`) is over, each once. */
  launchWaitsOver(now: number): number[] {
    const over = [...this.unanswered].filter(([, wait]) => now >= wait.until).map(([account]) => account);
    for (const account of over) this.unanswered.get(account)!.until = Infinity;
    for (const account of [...this.unanswered.keys()]) if (!this.pending.has(account)) this.unanswered.delete(account);   // gone for good: the connection let go
    return over.length === 0 ? over : this.sides().filter((s) => s.team !== null && over.includes(s.accountId) && this.due(s.accountId)).map((s) => s.accountId);
  }

  /** The match over and the room back in its lobby: whose page did not hear it. */
  matchEnded(room: Room, accountOf: (seat: number) => number | null): void {
    this.lost.clear();
    for (const seat of room.heldSeats()) { const account = accountOf(seat); if (account !== null) this.lost.add(account); }
  }

  /** Whether the account's page, now back on the seat kept for it (`kept`), is still in the match it lost: asked once. */
  missedEnd(account: number, kept: boolean): boolean {
    const lost = this.lost.delete(account), silent = this.unanswered.delete(account);
    return (lost || silent) && kept;
  }

  /** FREE-PLACE: the newcomers let in beside the places owed and not seated yet, each with the side given (null: none). */
  private readonly coming = new Map<number, Side | null>();
  /** FREE-PLACE: the newcomers let in to a spectator's place, to watch or to be queued, and not seated yet. */
  private readonly comingToWatch = new Set<number>();

  /**
   * FREE-PLACE (product track): somebody new -- no member on the way back, no seat here -- goes on once a place is free
   * beyond those owed and, while one of the line is still on the way back, those the line needs (`Lobby.placeFor`). One who
   * only watches never waits: in at once where a spectator's place is free beyond those owed, else refused in the full
   * room's own words. Resolves with the side to join, if one is given, or the refusal. Read again after each wait: what
   * freed the place (`seated`) serves the line first.
   */
  async letIn(account: number, room: () => Room | null, watch: boolean, forced: () => Side | null): Promise<{ side?: Side } | { refused: string }> {
    if (watch) {
      if (room()?.watcherPlace(this.spectatorsToCome(account)) === false) return { refused: TOO_MANY_SPECTATORS };
      this.comingToWatch.add(account);
      return {};
    }
    const place = (): { side?: Side; queued?: true } | null => room()?.newcomerPlace(
      [...this.coming].filter(([a]) => a !== account).map(([, side]) => side), this.spectatorsToCome(account),
      this.order.filter((a) => this.due(a)).length, forced() ?? undefined) ?? null;
    let has = place();
    while (this.pending.size > 0 && !has) {
      await this.pending.waitUntil(account, () => place() !== null);
      has = place();
    }
    if (this.pending.size > 0) {
      if (has?.queued) this.comingToWatch.add(account); else this.coming.set(account, has?.side ?? null);
    }
    return has?.side ? { side: has.side } : {};
  }

  /**
   * FREE-PLACE: a member back who has no place owed to them and is not seated by the line (`queuedBack`: they joined to play,
   * or a place was held for their claim) goes on as soon as a place is free beyond those owed, those the line ahead of them
   * needs and the newcomers' let in, or once nothing is owed (`owing`). Resolves with the side to join, if one is given.
   */
  async letBack(account: number, room: () => Room | null, forced: () => Side | null, owing: () => boolean): Promise<Side | undefined> {
    const place = (): { side?: Side; queued?: true } | null => {
      const rank = this.rank(account);
      return room()?.newcomerPlace([...this.coming].filter(([a]) => a !== account).map(([, side]) => side), this.spectatorsToCome(account),
        this.order.filter((a, i) => a !== account && i < (rank ?? Infinity) && this.due(a)).length, forced() ?? undefined, rank) ?? null;
    };
    while (owing()) {
      const has = place();
      if (has) { this.coming.set(account, has.side ?? null); return has.side; }
      await this.pending.waitUntil(account, () => !owing() || place() !== null);
    }
    return undefined;
  }

  /** The newcomer, or the member of `letBack`, is seated, or gone. */
  arrived(account: number): void { this.coming.delete(account); this.comingToWatch.delete(account); }

  /** The spectators' places spoken for beside `account`: the members on their way back with no player's side, and `comingToWatch`. */
  private spectatorsToCome(account: number): number {
    const owed = this.pending.size > 0 ? this.sides().filter((s) => s.team === null && this.due(s.accountId)).length : 0;
    return owed + [...this.comingToWatch].filter((a) => a !== account).length;
  }

  private due(account: number): boolean { return this.pending.has(account) && !this.seated(account); }

  /**
   * LOBBY_COMING_BACK_ADAPTATION (the owner, 2026-12-24: a name fainter while the player still holds a position and is coming
   * back; OT.R312, LATER 3609; product track, no original): the members whose place is kept over a map change and who are not
   * here, by name and side (null: none), for the lobby message alone. Not one whose hello is here and waits for a place
   * (`PendingMapRejoins.waiting`): their page is back, and no place is theirs yet. Read from what is owed itself, with no time of its
   * own; nothing decides by it -- not READY, START, the CPUs or the line.
   */
  comingBack(): { name: string; team: Side | null }[] {
    return this.pending.size === 0 ? [] : this.sides().filter((s) => this.due(s.accountId) && !this.pending.waiting(s.accountId)).map((s) => ({ name: s.name, team: s.team }));
  }

  /** The account's rank in the line kept, while it is on its way back. */
  rank(account: number): number | undefined {
    const at = this.order.indexOf(account);
    return at >= 0 && this.pending.has(account) ? at : undefined;
  }

  /** How many members ranked before `rank` are still on their way back. */
  ahead(rank: number): number { return this.order.filter((account, i) => i < rank && this.due(account)).length; }

  /** The places owed to players on their way back, by the side each had. */
  owed(): Record<Side, number> {
    const owed = { seal: 0, terrorist: 0 };
    if (this.pending.size > 0) for (const s of this.sides()) if (s.team !== null && this.due(s.accountId)) owed[s.team]++;
    return owed;
  }
}
