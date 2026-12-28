import type { LobbyPlayer } from './lobby';
import { chatCut } from '../../match/src/gameChat';

/**
 * SA-7a (the server split; the seat's ruling 2): the game line's pure rules -- the field, the cut, the printable rule,
 * the scopes -- live in `packages/match/src/gameChat.ts`, the one source the match process and this service read;
 * re-exported here unchanged.
 */
export {
  CHAT_LINE_CHARS, CHAT_MESSAGE_FIELD, CHAT_PRINTABLE_ADAPTATION, ChatRateLimit, GAME_CHAT_SCOPE, ROUND_CHAT_RATE_ADAPTATION, chatCut,
  gameChatReaches, gameChatScope, roundChatReaches, type GameChatScope, type GameChatSide, type RoundChatSeat,
} from '../../match/src/gameChat';

/**
 * SVC-18: lobby text chat -- a line to a room's channel, a whisper to one player, the 63-character cut, the filter hook
 * SVC-17 (the ignore list) and SVC-23 (the chat filter) fill. Web research 263 §1-§3 is the reading; nothing is drawn
 * here (W10.R4: the panels stay parked, ONL-23's).
 *
 * **The transport, as the client reads it (research 263 §1).**
 * - The briefing room's line is the lobby server's (MLS): `SendMediusChat` (`FUN_0027d220` D:L125872-125880, through ELF
 *   0x27d250) reaches `FUN_002f4860` (D:L194526-194590): the text filter (Lobby 0x98) and then, in its callback
 *   `FUN_002f4ba0` (D:L194653-194711), `ChatMessage` (Lobby 0x3b) type 0, target -1. Its receivers get `ChatFwdMessage`
 *   (Lobby 0x3c), read by `FUN_002f4ef0` (D:L194781-194803, registered by `FUN_00300840` D:L202025-202046). Here: the
 *   lobby's HTTP seam, `/lobby/chat` and `/lobby/chat-lines` (`lobbyHttp.ts`).
 * - The game lobby's line is the game session's (DME): `SendChatText` (`FUN_0027cb80` D:L125617-125625) with no recipient
 *   goes to `FUN_002ba850` (D:L160057-160063) -- the lobby server's text filter -- then `FUN_002ba870` (D:L160067-160114)
 *   sends it to every peer of the game session (`FUN_0030cef0(0x45a0c0, ...)` D:L160109) and draws the sender's own
 *   line (D:L160111); the peers' handler is `FUN_002ba9d0` (D:L160117-160194, registered at D:L159083). Here: the game
 *   socket's `chat` event, relayed by the bridge to the game's other seats (`gameLine`).
 * - A whisper is the lobby server's from either screen: a recipient's name sends `FindPlayer` (Lobby 0x39) by name, then
 *   `ChatMessage` type 1 to the account found (`FUN_002f4860` D:L194573-194586; `FUN_002f4a20` D:L194594-194651;
 *   the game lobby's `FUN_0027cbb0` D:L125627-125640 takes this path whenever a recipient is named).
 *
 * The sender is never sent its own line: our Horizon relays a broadcast to every member of the channel but the sender
 * (desktop@be557831 `MLS.cs:4113-4150`) and the console draws its own (D:L194700-194707; D:L160111).
 */

/** `MediusChatMessageType` (desktop@be557831 `RT.Common/Types.cs:360-367`): the two the client sends (D:L194561, D:L194575). */
export const CHAT_MESSAGE_TYPE = { Broadcast: 0, Whisper: 1 } as const;

/** `MediusCallbackStatus` AccountNotFound (desktop@be557831 `RT.Common/Types.cs:72`): FindPlayer's answer for no such player. */
export const FIND_PLAYER_NOT_FOUND = -998;

/**
 * ROOM_CHAT_LINES_READING: the briefing room's panel keeps a room's last 11 lines -- past 10 the oldest is dropped before
 * the new one is added (`FUN_001f5020` D:L55057-55101, D:L55110-55154; 0x80-byte records, the name at +0x1c, the type
 * at +0x3c, the text at +0x40). The client keeps the history, not the server: a page's undelivered lines (the HTTP
 * seam's mailbox, `CHAT_POLL_ADAPTATION`) are held to the same count, the most its panel would show. [reading]
 */
export const ROOM_CHAT_LINES_READING = 11;

/**
 * ROOM_LINE_SKIPS_GAME_SEATS_READING. The client's half is a reading: a room's line (type 0) is drawn only while the lobby
 * client's state is 11, logged in (`FUN_002f4ef0` D:L194797); a seat in a game puts it in state 17 (JoinGame's reply,
 * `FUN_002edba0` D:L190483-190484), so a player seated in a game sees no briefing-room line; a whisper (type 1) is drawn
 * in every state. The server's half -- the line not sent to a member of the room seated in a game -- transcribes nothing:
 * whether Sony's server forwarded it is not observable, so it is **inferred** from the client's gate until ONL-32's
 * transcript. [reading: the client's gate; the server's delivery inferred until ONL-32]
 */
export const ROOM_LINE_SKIPS_GAME_SEATS_READING = 'a member seated in a game is not sent the room\'s line' as const;

/**
 * WHISPER_REACH_READING. The client's half is a reading: it finds the recipient by name lobby-wide (FindPlayer,
 * `FUN_002f4860` D:L194573-194586) and draws a whisper in every lobby state (D:L194794-194799) and, in a round, from
 * outside it when EnableExternalWhispers is on (`FUN_001f7ff0` D:L56712). **Whom FindPlayer finds** (LATER 1550, the main
 * controller's ruling 2026-11-24): every logged-in player -- in a briefing room, seated in a game, or resting on the
 * SOCOM II ONLINE main menu. Four sources agree and none disagrees: our Horizon answers FindPlayer from every logged-in
 * player (desktop@be557831 `MLS.cs:1346-1396`); its failure's caption names a log-in, not a room (334, "does not exist or
 * is not currently logged in"; the ignore list's #376 the same); the original's friend row draws a player whose lobby is
 * named "Medius..." as MAIN MENU (`FUN_00301a70` D:L202724-202778, the strings at S:0x3f6090 / S:0x3f6098), so a player
 * on the main menu is on a lobby world, where FindPlayer looks; and the port's own presence already shows that player
 * online at the main menu (`ladder.ts` `roomPresence`, the `MAIN_MENU_*_PLACEHOLDER`s). FindPlayer is one message
 * (Lobby 0x39) whichever screen sends it -- a whisper, ADD NEW FRIEND (`FUN_003013c0` D:L202524-202528) -- so the server
 * answers both alike. Before LATER 1550 the set was the room service's rooms and game seats, which no source named, and
 * a player on the main menu was answered caption 334 though logged in. The whisper is carried to the one found
 * (the client followed, not Horizon, whose ChatMessage alone looks the recipient up in the sender's channel,
 * `MLS.cs:4119`, `:4152-4163`); the page at the main menu polls its lines (`/lobby/chat-lines`). [reading: the client's
 * search and drawing, Horizon's FindPlayer and the friend row's MAIN MENU; the server's carrying of the line inferred
 * until ONL-32]
 */
export const WHISPER_REACH_READING = 'any logged-in player: in a briefing room, in a game, or on the main menu' as const;

/**
 * CHAT_POLL_ADAPTATION (a browser adaptation of the transport): the lobby server pushes `ChatFwdMessage` on the console's
 * connection; the HTTP seam has no push, so each receiver's lines wait in a mailbox (`ROOM_CHAT_LINES_READING` at most)
 * and the page takes them with `/lobby/chat-lines`. The lines' fields are `ChatFwdMessage`'s. Its cost: a line reaches
 * the page one poll late (the period is ONL-23's, not set yet), and lines past 11 between two polls are dropped, oldest
 * first -- lines the console would have drawn and then scrolled off its 11.
 */
export const CHAT_POLL_ADAPTATION = 'the receiver\'s lines wait for its poll' as const;

/**
 * CHAT_FILTER_PLACEHOLDER (SVC-23; H-next d, H34 open): the text filter's default -- none beyond the cut. `ChatHooks.line`
 * is left unset (`createServices`), so a line goes as `chatCut` makes it: its first 63 characters, nothing replaced.
 * What the original did, read on the client's send path (research 263 §5.3): before every online line the console asks
 * the lobby server's TextFilter (Lobby 0x98, type 1 Replace) -- the briefing room's line through `FUN_002f4860`
 * (D:L194565-194571), a whisper's after its FindPlayer through that reply's callback `FUN_002f4a20` (D:L194614-194647),
 * the game lobby's through `FUN_002f4df0` (D:L194753-194759, called at D:L160062) --
 * and sends the text the reply carries: the callback `FUN_002f4ea0` (D:L194765-194778) hands the reply's text field
 * (+0x15) on to `FUN_002f4ba0` or `FUN_002ba870` without reading its status. The client holds no word list of its own; a
 * LAN game's line skips the request (`FUN_00281d40` D:L128313-128320). So a filter existed on the server, Sony's, and
 * what it replaced is unread: no capture holds a TextFilter exchange (the s4 slice has none). What a server-side one
 * would be: our Horizon's Replace answer, a configured pattern's matches removed and the text trimmed
 * (desktop@be557831 `Server.Medius/Medius/MLS.cs:3959-4000`, `Server.Medius/Program.cs:443-482`; its own chat check
 * drops a matching line, `MLS.cs:3889-3890`; the patterns are configuration, V24). Building one is a deviation until
 * its words are known. Settles: the owner (H-next d), or ONL-32's transcript of a TextFilter exchange. [placeholder]
 */
export const CHAT_FILTER_PLACEHOLDER = 'none beyond the cut' as const;

/** A `ChatMessage` (Lobby 0x3b) as the client fills it: type +0x28, target +0x2c (-1 for a room's line), message +0x30. */
export interface ChatMessageRequest { messageType: number; targetId: number; message: string }

/** One `ChatFwdMessage` (Lobby 0x3c, desktop@be557831 `RT.Models/Lobby/MediusChatFwdMessage.cs:15-20`): what `FUN_002f4ef0` reads. */
export interface ChatFwd { originatorAccountId: number; originatorAccountName: string; messageType: number; message: string }

/** FindPlayer's reply (Lobby 0x3a) as `FUN_002f4a20` reads it: the status (+0x18) and the account (+0x48). */
export interface FindPlayerReply { status: number; accountId: number; accountName: string }

/** What chat reads of the room service (`RoomService`) and the accounts (`ServiceStore.accountByName`). */
export interface ChatWorld {
  roomMembers(roomId: number): readonly number[];
  roomOf(accountId: number): number | null;
  gameOf(accountId: number): number | null;
  accountByName(name: string): LobbyPlayer | null;
  /**
   * Whether the account is logged in (a live session), for a player resting on the main menu (`WHISPER_REACH_READING`,
   * LATER 1550); absent, none is -- the lobby is then the rooms and game seats alone.
   */
  loggedIn?(accountId: number): boolean;
}

/**
 * The filter hook. `line`: the text filter the client asks before every line (Lobby 0x98, Replace, D:L194565; our
 * Horizon's own check drops a failing line, desktop@be557831 `MLS.cs:3889-3890`) -- SVC-23's: the text to send, or null
 * to drop the line; unset under `CHAT_FILTER_PLACEHOLDER` (no filter beyond the cut). `receives`: whether a receiver
 * takes a sender's line -- SVC-17's ignore list (W10.R4: dropped for the ignorer, kept for a third; the game lobby's
 * handler drops an ignored sender's line, `FUN_002ba9d0` D:L160150).
 * Absent, `line` and `receives` are a no-op each: every line as sent, every receiver taking it. `muted` is always given.
 */
export interface ChatHooks {
  line?: (from: LobbyPlayer, message: string) => string | null;
  receives?: (fromAccountId: number, toAccountId: number) => boolean;
  /**
   * LATER 1682 (product track, an operations adaptation -- no original): an account whose
   * text chat is refused now (`edition.ts`, `talkRefused`): its room line, whisper and
   * game lobby line go nowhere, silently (it was told of the act by its message); it still receives.
   */
  muted: (accountId: number) => boolean;
}

export class ChatService {
  private readonly mail = new Map<number, ChatFwd[]>();

  constructor(private readonly world: ChatWorld, private readonly hooks: ChatHooks) {}

  /**
   * FindPlayer by name (Lobby 0x39, search type 1): an account on the lobby (`WHISPER_REACH_READING`: in a room, a game
   * seat, or logged in on the main menu), else AccountNotFound with the request's id (the client's 0, D:L194580) and
   * name, as our Horizon answers (desktop@be557831 `MLS.cs:1370-1379`).
   */
  findPlayer(name: string): FindPlayerReply {
    const found = this.world.accountByName(name);
    if (!found || !this.onLobby(found.accountId)) return { status: FIND_PLAYER_NOT_FOUND, accountId: 0, accountName: name };
    return { status: 0, accountId: found.accountId, accountName: found.name };
  }

  /**
   * A `ChatMessage` from the lobby (no reply, research 97 §5 row 31). Type 0: to every member of the sender's room but
   * the sender and the members seated in a game (`ROOM_LINE_SKIPS_GAME_SEATS_READING`); type 1: to the account named,
   * if on the lobby. Another type does nothing (our Horizon logs it unhandled, `MLS.cs:4165-4169`).
   */
  send(from: LobbyPlayer, req: ChatMessageRequest): void {
    const message = this.filtered(from, req.message);
    if (message === null) return;
    const fwd: ChatFwd = { originatorAccountId: from.accountId, originatorAccountName: from.name, messageType: req.messageType, message };
    if (req.messageType === CHAT_MESSAGE_TYPE.Broadcast) {
      const room = this.world.roomOf(from.accountId);
      if (room === null) return;
      for (const to of this.world.roomMembers(room)) {
        if (to !== from.accountId && this.world.gameOf(to) === null) this.post(from.accountId, to, fwd);
      }
    } else if (req.messageType === CHAT_MESSAGE_TYPE.Whisper) {
      if (this.onLobby(req.targetId)) this.post(from.accountId, req.targetId, fwd);
    }
  }

  /** The receiver's waiting lines, oldest first, taken (`CHAT_POLL_ADAPTATION`). */
  lines(accountId: number): ChatFwd[] {
    const out = this.mail.get(accountId) ?? [];
    this.mail.delete(accountId);
    return out;
  }

  /**
   * The game lobby's line (`FUN_002ba870`): the text to relay and the seats (accounts) it goes to -- every other seat of
   * the game the caller names (SVC-19: those its scope reaches, `gameChatReaches`), players and watchers, each through
   * the `receives` hook -- or null when the console sends none.
   */
  gameLine(from: LobbyPlayer, text: string, seats: readonly number[]): { message: string; to: number[] } | null {
    const message = this.filtered(from, text);
    if (message === null) return null;
    return { message, to: seats.filter((to) => to !== from.accountId && this.takes(from.accountId, to)) };
  }

  /** The session ended (`AccountService`'s `onEnd`): its waiting lines go. */
  forget(accountId: number): void {
    this.mail.delete(accountId);
  }

  private filtered(from: LobbyPlayer, text: string): string | null {
    if (this.hooks.muted(from.accountId)) return null;   // the mute gate
    const cut = chatCut(text);
    if (cut === null) return null;
    const out = this.hooks.line ? this.hooks.line(from, cut) : cut;
    return out === null ? null : chatCut(out);
  }

  private takes(from: number, to: number): boolean {
    return this.hooks.receives ? this.hooks.receives(from, to) : true;
  }

  /** On the lobby (`WHISPER_REACH_READING`): in a room, seated in a game, or logged in on the main menu. */
  private onLobby(accountId: number): boolean {
    return this.world.roomOf(accountId) !== null || this.world.gameOf(accountId) !== null || (this.world.loggedIn?.(accountId) ?? false);
  }

  private post(from: number, to: number, fwd: ChatFwd): void {
    if (!this.takes(from, to)) return;
    const box = this.mail.get(to) ?? [];
    box.push({ ...fwd });
    if (box.length > ROOM_CHAT_LINES_READING) box.splice(0, box.length - ROOM_CHAT_LINES_READING);
    this.mail.set(to, box);
  }
}
