/**
 * CLAN-INVITES (the owner's word, 2026-11-10 ~20:35Z: "ensure ... that clan invites come in live for a player that
 * recieves one"; research 273 §10): central's half of `CLAN_INVITE_LIVE_ADAPTATION`.
 *
 * CLAN_INVITE_LIVE_ADAPTATION (a browser adaptation, no original): the original asks the received list only at SOCOM II
 * ONLINE's `init_screen` (`CheckMyInvites`, `FUN_0027a3c0` D:L124390-124397 -> `FUN_002e8650` D:L187564-187581), in
 * RESPOND TO INVITES' `find_invited_players` loop (`WAIT 30`) and after a respond's reply (`FUN_002e8a60`
 * D:L187710-187720) -- research 273 §3, §4 -- so an invitation sent to a player resting on SOCOM II ONLINE lights his
 * INVITATIONS row only when he next enters the menu. Here central marks a logged-in account whose received list changed
 * (an invitation to it, that invitation's revoke, its clan's disband: `ClanService`'s `invitationsChanged`), and the
 * page's existing `/lobby/chat-lines` poll (`CHAT_POLL_MS_ADAPTATION`, 1 s, while the lobby is up) carries
 * `clanInvitations: true` once; the page then asks CheckMyClanInvitations again (`MyClanInvitations.refresh`), and the
 * original's own reply handling and `TurnOnInvitations` draw the row. No new request, connection or period: one set
 * lookup per poll; a change reaches the page up to one poll late. An account off line is not marked -- its login's
 * `init_screen` asks the list -- and a session's end forgets its mark. The original's screens, requests and replies
 * are unchanged; only when the list is asked again is ours.
 */
export const CLAN_INVITE_LIVE_ADAPTATION = 'a changed received list marked on the invitee\'s /lobby/chat-lines reply; the page asks the list again' as const;

export interface ClanInviteNoticesOptions {
  /** Whether the account has a live session (`AccountService.loginAt`); absent, every account is. */
  online?: (accountId: number) => boolean;
}

/** The marks: the logged-in accounts whose received list changed since their last poll. */
export class ClanInviteNotices {
  private readonly marked = new Set<number>();

  constructor(private readonly o: ClanInviteNoticesOptions = {}) {}

  /** The account's received list changed: marked while it is logged in, else nothing (its next login asks the list). */
  mark(accountId: number): void {
    if (this.o.online?.(accountId) ?? true) this.marked.add(accountId);
  }

  /** The account's poll: true once after a mark, the mark taken. */
  take(accountId: number): boolean {
    return this.marked.delete(accountId);
  }

  /** The session ended (`AccountService`'s `onEnd`): its mark goes. */
  forget(accountId: number): void {
    this.marked.delete(accountId);
  }
}
