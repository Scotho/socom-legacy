import type { LobbyPlayer } from './lobby';
import { fitsField, WIDTHS } from './serviceStore';

/**
 * NU-14 (the owner's playtest, 2026-10-15; research 273 §2.2, research 269 §1.6): AccountGetID, the lookup of a typed
 * name that two of the console's requests begin with -- the clan invite (`FUN_002e7600` D:L187034-187038, its reply
 * `FUN_002e7850` D:L187049-187083) and the ignore list's add (`FUN_00300c50` D:L202232-202236, its reply `FUN_00300db0`
 * D:L202246-202273). Each builds 0x46 bytes -- the session key at +0x15, the name at +0x26, 32 bytes at most -- posted by
 * `FUN_00649e28` (D:L561475-561495), and reads the reply's status (+0x1c) and account (+0x18). Horizon's ids
 * (`desktop@be557831` `RT.Common/Types.cs:597-598`). Served at `/lobby/account-id` (`lobbyHttp.ts`); the page asked
 * SVC-18's FindPlayer before, which then found only a player in a briefing room or a game seat (`chat.ts` `findPlayer`;
 * since LATER 1550 also one logged in on the main menu, never one logged off).
 */
export const ACCOUNT_GET_ID_PAIR = { op: 'accountId', request: 'Lobby 0x17', length: 0x46, reply: 'Lobby 0x18' } as const;

/** MediusAccountNotFound (`Types.cs:72`): AccountGetID's answer for a name it does not find (`MLS.cs:488-494`). */
export const ACCOUNT_NOT_FOUND_STATUS = -998;

/** AccountGetID's request (`MediusAccountGetIDRequest.AccountName`, the console's +0x26:32) and its reply's two fields. */
export interface AccountIdRequest { accountName: string }
export interface AccountIdReply { status: number; accountId: number }

/**
 * ACCOUNT_GET_ID_PRESENCE_OWNER (the owner's ruling, 2026-11-10, CLAN-INVITES; research 273 §7, §10): which accounts
 * AccountGetID finds -- any account of the name, logged in or not; else AccountNotFound (Horizon's `MLS.cs:488-494`). **The owner's
 * value, against the best reading of the original.** The best reading is NU-14's (2026-10-15): an account with a live
 * session only -- the disc's own wording for this request's failure, IGNORE's #376 "That player does not exist or is not
 * currently logged in." (`dlgIgnoreList.rdr`'s MP_PLAYER_NOT_FOUND, research 269 §1.1, §1.6), and the console's invite
 * whispering its text to the account it found (`FUN_002e7850` D:L187049-187083 -> `FUN_002f4d60`), a message for a
 * player on line. The owner ruled the other way on a player's report that invites failed unless the invitee was online:
 * "ensure clan invites are sent to accounts that exist but are offline" (2026-11-10 ~20:35Z). The value is Horizon's database lookup
 * (`desktop@be557831` `Server.Medius/Medius/MLS.cs:468-497` -> `Server.Database/DbController.cs:159-182`: the
 * application's account whose name lower-cased equals the request's, :167; Success and its id, :479-486); the invite's own
 * caption #390 "That player does not exist." (research 273 §1) and the invitation stored for the invitee's next
 * CheckMyInvites (`FUN_002e8650` D:L187564-187581) sit with it, but do not outweigh #376. The server cannot tell the
 * ignore list's add (`FUN_00300c50` D:L202232-202236, the same request) from the invite's lookup, so a logged-off player
 * can now be ignored too -- the owner's to confirm or overturn (HUMAN_TASKS H441; the default: allowed, following his
 * clan word). The name compared as the store keys names (`nameKey`; Horizon lower-cases). ONL-32's transcript of an
 * invite (or an ignore add) of a player off line would show Sony's rule.
 */
export const ACCOUNT_GET_ID_PRESENCE_OWNER = 'any account of the name, logged in or not; else AccountNotFound' as const;

/** What the lookup reads: the store's account of a name (`ServiceStore.accountByName`); no session (`ACCOUNT_GET_ID_PRESENCE_OWNER`). */
export interface AccountGetIdWorld {
  accountByName(name: string): { id: number } | null;
}

export class AccountGetIdService {
  constructor(private readonly world: AccountGetIdWorld) {}

  /**
   * AccountGetID for the session's caller (any caller: Horizon asks only for a session, `MLS.cs:471-472`): the account of
   * the name, logged in or not (`ACCOUNT_GET_ID_PRESENCE_OWNER`, the owner's ruling), Success and its id; else AccountNotFound and the
   * account 0 (the reply's default). A name past the field (`WIDTHS.accountName`) is no account's.
   */
  lookup(_player: LobbyPlayer, req: AccountIdRequest): AccountIdReply {
    const a = fitsField(req.accountName, WIDTHS.accountName) ? this.world.accountByName(req.accountName) : null;   // fitsField: 1..31 bytes, no NUL
    return a ? { status: 0, accountId: a.id } : { status: ACCOUNT_NOT_FOUND_STATUS, accountId: 0 };
  }
}
