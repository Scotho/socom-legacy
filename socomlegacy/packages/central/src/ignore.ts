import { PLAYER_STATUS } from './clans';
import type { LobbyPlayer } from './lobby';
import { PLAYER_INFO_WITHHELD_STATUS_READING } from './playerInfo';
import { StoreError } from './serviceStore';

/**
 * SVC-17: the ignore list -- GetIgnoreList, AddToIgnoreList, RemoveFromIgnoreList over the store's `ignored` list, and
 * the chat's `receives` hook (SVC-18's, `chat.ts`) filled from it. Web research 263 §4 is the reading; no page draws the
 * list (W10.R4: the panels stay parked).
 *
 * **The console's side.** `dlgIgnoreList`'s ADD takes a name (`PLAYER_IGNORE_NAME`, `S:0x3eee00`; `FUN_00279f50`
 * D:L124215-124230) to `FUN_00300c50` (D:L202208-202244): a name already on its list raises PLAYER_IS_IGNORED
 * (`S:0x3f5fa0`, D:L202239) and sends nothing; else AccountGetID by name, whose reply `FUN_00300db0` (D:L202246-202273)
 * checks under the label "FindIgnoreListPlayerID" (`S:0x3f5fc0`, D:L202258 -- the step's name for its status check,
 * `FUN_002f42d0` D:L194338-194344 answers `status == 0`, not a filter): a failure raises MP_PLAYER_NOT_FOUND, a success
 * sends AddToIgnoreList with the account (+0x28); its reply `FUN_00300e60` (D:L202275-202301) raises MP_IGNORE_LIST_FULL
 * (`S:0x3f6010`) on **any** status but Success (V4) and else asks GetIgnoreList again. REMOVE sends RemoveFromIgnoreList
 * only for an account on its list (`FUN_00300fe0` D:L202343-202366); its reply (`FUN_003010c0` D:L202370-202386) asks the
 * list again on Success and says nothing on a failure. GetIgnoreList's reply (`FUN_00300f70` D:L202321-202340) adds each
 * Success row to the client's list (`FUN_00301ed0` D:L202884-202948: one row per account id, D:L202914-202921) and draws
 * `IgnoreListVar` (`S:0x3f6150`) at the row ending the list or at any other status (`FUN_00301920` D:L202685-202721: the
 * account id, the name, and one glyph for a PlayerStatus of 0 and another for the rest, D:L202705-202710).
 *
 * **The server's side**, our Horizon at the pin (desktop@be557831 `server/horizon-server/Server.Medius/Medius/MLS.cs`,
 * `Server.Database/DbController.cs`): a request without a logged-in session throws (`MLS.cs:757-762`, `:827-832`,
 * `:867-872`) -- ours answers 401 at the endpoint and reads no body. The rest per pair below.
 */

/** The statuses these pairs answer, as `MediusCallbackStatus` numbers them (desktop@be557831 `RT.Common/Types.cs:82, :114, :136-137`). */
export const IGNORE_STATUS = { Success: 0, NoResult: 1, DBError: -988, MaxExceeded: -956 } as const;

/** The pairs, with Horizon's Lobby ids (`Types.cs:766-771`) and the length the console's builder posts (research 97 §2.4). */
export const IGNORE_PAIRS = [
  { op: 'list', request: 'Lobby 0xc0', length: 0x26, reply: 'Lobby 0xc1' },
  { op: 'add', request: 'Lobby 0xc2', length: 0x2c, reply: 'Lobby 0xc3' },
  { op: 'remove', request: 'Lobby 0xc4', length: 0x2c, reply: 'Lobby 0xc5' },
] as const;

/**
 * IGNORE_LIST_CAP_PLACEHOLDER: the most accounts a list holds, and the status past it. Horizon has no cap (its store
 * appends, `DbController.cs:906-913`); the client's message for any refused add is MP_IGNORE_LIST_FULL (`FUN_00300e60`
 * D:L202287-202290, V4), so Sony's server had one, unread. The client has no cap of its own: its list is a growable
 * vector of 0x48-byte records (`FUN_003022f0` D:L203040+ doubles it), resized to 64 empty records at boot
 * (`FUN_00402420` D:L328712; `FUN_00303250` D:L203744-203747 fills them zeroed), which the first fetch empties
 * (`FUN_00302fc0` D:L202312) and inserts grow past freely. 64 is that boot count, no evidence of a cap -- the only number
 * the client gives, so the default. The status MaxExceeded (-956, `Types.cs:114`) is the
 * one the clan caps answer (`CLAN_CAP_PLACEHOLDER`); the console shows the same message for any. Settles: ONL-32's
 * transcript of an add past the original's cap. [placeholder]
 */
export const IGNORE_LIST_CAP_PLACEHOLDER = { entries: 0x40, status: IGNORE_STATUS.MaxExceeded } as const;

/**
 * IGNORE_SELF_STATUS_PLACEHOLDER: an account ignoring itself. The console does not stop it (`FUN_00300c50` checks only its
 * list); Horizon's store takes it (`DbController.cs:902-915`) and answers Success; ours keeps no account on its own lists
 * (`serviceStore.ts`'s check of a relation), so it answers DBError, Horizon's answer for an add its store refuses
 * (`MLS.cs:852-859`) -- MP_IGNORE_LIST_FULL on the console either way but Horizon's. Settles: ONL-32. [placeholder]
 */
export const IGNORE_SELF_STATUS_PLACEHOLDER = IGNORE_STATUS.DBError;

/**
 * IGNORE_PLAYER_STATUS_READING: a row's PlayerStatus. Horizon's is the client's status -- Disconnected unless connected
 * and logged in, InGameWorld in a game, else InChatWorld (`MLS.cs:778-785`; desktop@be557831
 * `Server.Medius/Medius/Models/ClientObject.cs:300-309`). Ours is the `presence` hook's, which `createServices` wires to
 * the room service and the accounts: InGameWorld (3) seated in a game, InChatWorld (2) in a briefing room, logged in and
 * in neither the menus' lobby's status (`MAIN_MENU_PRESENCE_PLACEHOLDER`, `ladder.ts`: InChatWorld; CLAN-DOT, research 272
 * §12 -- the port's narrowing to Disconnected retired, `AccountService.loginAt` the session-by-account lookup), logged
 * off Disconnected (0); the console draws zero one glyph and the rest the other (D:L202705-202710). [reading: Horizon's
 * game and room states; the menus' a placeholder]
 */
export const IGNORE_PLAYER_STATUS_READING = 'in a game 3, in a room 2, logged in the menus\' lobby 2, else Disconnected 0' as const;

/**
 * IGNORED_LOBBY_LINE_READING: the lobby server does not forward a room's line or a whisper (`ChatFwdMessage`, Lobby 0x3c)
 * from an account on the receiver's ignore list. The client's half is a reading: the console never consults its list
 * for a lobby line -- `FUN_002f4ef0` (D:L194781-194803) reads the type, the lobby state, the name and the text only, and
 * the list's lookup (`FUN_003008e0` D:L202062-202086) has two callers, the game session's line (D:L160150) and the voice
 * mute at a join (D:L166404) -- so whatever the lobby server forwards is drawn. The server's half -- the line not sent
 * -- transcribes nothing: our Horizon's ChatMessage consults no list (`MLS.cs:4113-4163`), and that the original's did is
 * **inferred** (the list is the lobby server's: kept by its AddToIgnoreList and GetIgnoreList; the console filters only
 * what the lobby server does not carry) and is the plan's ruling (W10.R4), until ONL-32's transcript. [reading: the
 * client's half; the server's drop inferred until ONL-32]
 */
export const IGNORED_LOBBY_LINE_READING = 'the lobby server does not forward an ignored sender\'s line or whisper' as const;

/**
 * IGNORED_GAME_LINE_ADAPTATION (a port adaptation of where the drop happens): the game lobby's line is the game
 * session's, relayed by the DME server to every peer (research 263 §1), and the console's receiver drops it when the
 * sender's name is on its ignore list (`FUN_002ba9d0` D:L160149-160152: the sender's name, `FUN_002c3a70`
 * D:L165181-165200, looked up by `FUN_003008e0` with the case-blind compare `FUN_00198b80` D:L15551+). The page keeps no
 * ignore list, so the bridge drops it before sending (`ChatService.gameLine` through `receives`), by account -- one
 * name per account, compared case-blind by the store (`nameKey`). What the ignorer sees is the console's; the cost: none
 * seen (a line the console would receive and drop is not sent).
 */
export const IGNORED_GAME_LINE_ADAPTATION = 'the bridge drops it where the console\'s receiver would' as const;

/** GetIgnoreList's reply row (Lobby 0xc1, `RT.Models/Lobby/MediusGetIgnoreListResponse.cs:26-30`): what `FUN_00300f70` reads. */
export interface IgnoreEntry { status: number; ignoreAccountId: number; ignoreAccountName: string; playerStatus: number; endOfList: boolean }

/** AddToIgnoreList's and RemoveFromIgnoreList's request field (+0x28, `MediusAddToIgnoreListRequest.cs:19`, `MediusRemoveFromIgnoreListRequest.cs:18`). */
export interface IgnoreRequest { ignoreAccountId: number }

/** What the ignore list reads and writes of the store (`ServiceStore`). */
export interface IgnoreStore {
  account(id: number): { id: number; name: string; ignored: readonly number[] } | null;
  addIgnored(id: number, otherId: number): void;
  removeIgnored(id: number, otherId: number): void;
}

export interface IgnoreOptions {
  /** A row's PlayerStatus (`IGNORE_PLAYER_STATUS_READING`); absent, Disconnected. */
  presence?: (accountId: number) => number;
  /**
   * SVC-15, PROFILE-PRIVACY (W18.R4; research 268 §3.3): whether the list's owner may see where a listed player is --
   * PLAYER INFO's `seesWhereabouts`; a row he may not carries `PLAYER_INFO_WITHHELD_STATUS_READING` (Disconnected), as
   * PLAYER INFO and the ladder's rows withhold it. Absent, every row's status, as the original's list showed it.
   */
  sees?: (asker: number, target: number) => boolean;
}

export class IgnoreService {
  constructor(private readonly store: IgnoreStore, private readonly opts: IgnoreOptions = {}) {}

  /**
   * GetIgnoreList (`MLS.cs:754-822`): a Success row per listed account in the list's order, the last ending the list
   * (`:776-797`); none, one NoResult row ending it (`:799-807`); the caller's account not read, one DBError row (`:810-819`).
   */
  list(player: LobbyPlayer): IgnoreEntry[] {
    const me = this.store.account(player.accountId);
    if (!me) return [{ status: IGNORE_STATUS.DBError, ignoreAccountId: 0, ignoreAccountName: '', playerStatus: 0, endOfList: true }];
    const rows: IgnoreEntry[] = [];
    for (const id of me.ignored) {
      const other = this.store.account(id);
      if (!other) continue;
      rows.push({
        status: IGNORE_STATUS.Success, ignoreAccountId: other.id, ignoreAccountName: other.name,
        playerStatus: this.opts.sees && !this.opts.sees(me.id, other.id) ? PLAYER_INFO_WITHHELD_STATUS_READING : this.opts.presence?.(other.id) ?? PLAYER_STATUS.Disconnected,
        endOfList: false,
      });
    }
    if (rows.length === 0) return [{ status: IGNORE_STATUS.NoResult, ignoreAccountId: 0, ignoreAccountName: '', playerStatus: 0, endOfList: true }];
    rows[rows.length - 1]!.endOfList = true;
    return rows;
  }

  /**
   * AddToIgnoreList (`MLS.cs:824-862`; `DbController.cs:894-930`): either account unknown, DBError (`:902-904` false ->
   * `MLS.cs:852-859`); the caller itself, `IGNORE_SELF_STATUS_PLACEHOLDER`; an account already listed, Success and no
   * second row (Horizon's Success, `MLS.cs:844-851`; the console keeps one row per account, `FUN_00301ed0`
   * D:L202914-202921); a full list, `IGNORE_LIST_CAP_PLACEHOLDER`; else the account added, Success; a store that fails the
   * write, DBError (`MLS.cs:852-859`).
   */
  add(player: LobbyPlayer, req: IgnoreRequest): { status: number } {
    const me = this.store.account(player.accountId);
    const other = this.store.account(req.ignoreAccountId);
    if (!me || !other) return { status: IGNORE_STATUS.DBError };
    if (other.id === me.id) return { status: IGNORE_SELF_STATUS_PLACEHOLDER };
    if (me.ignored.includes(other.id)) return { status: IGNORE_STATUS.Success };
    if (me.ignored.length >= IGNORE_LIST_CAP_PLACEHOLDER.entries) return { status: IGNORE_LIST_CAP_PLACEHOLDER.status };
    return this.write(() => this.store.addIgnored(me.id, other.id));
  }

  /**
   * RemoveFromIgnoreList (`MLS.cs:864-902`; `DbController.cs:937-974`): either account unknown, DBError (`:945-947` false
   * -> `MLS.cs:892-899`); else the account taken off the list -- one not on it, no change -- and Success (`:948-960`,
   * `MLS.cs:884-891`); a store that fails the write, DBError.
   */
  remove(player: LobbyPlayer, req: IgnoreRequest): { status: number } {
    const me = this.store.account(player.accountId);
    const other = this.store.account(req.ignoreAccountId);
    if (!me || !other) return { status: IGNORE_STATUS.DBError };
    if (!me.ignored.includes(other.id)) return { status: IGNORE_STATUS.Success };
    return this.write(() => this.store.removeIgnored(me.id, other.id));
  }

  /** Whether `ignorerId`'s list holds `otherId`. */
  ignores(ignorerId: number, otherId: number): boolean {
    return this.store.account(ignorerId)?.ignored.includes(otherId) ?? false;
  }

  /**
   * The chat's `receives` hook (`ChatHooks`): a receiver takes a sender's line unless its list holds the sender -- the
   * lobby's line and whisper (`IGNORED_LOBBY_LINE_READING`) and the game lobby's line (`IGNORED_GAME_LINE_ADAPTATION`).
   * One way: the ignored player still takes the ignorer's lines.
   */
  receives(fromAccountId: number, toAccountId: number): boolean {
    return !this.ignores(toAccountId, fromAccountId);
  }

  private write(change: () => void): { status: number } {
    try {
      change();
      return { status: IGNORE_STATUS.Success };
    } catch (e: unknown) {
      if (e instanceof StoreError) return { status: IGNORE_STATUS.DBError };
      throw e;
    }
  }
}
