/**
 * SVC-15 (web sprint 18, wave 3; W18.R4; research 268 §3): the briefing room's PLAYER LIST -- GetLobbyPlayerNames_ExtraInfo
 * (Lobby 0xdc, its reply Lobby 0xdd one row at a time; the client's registration `DAT_00686e20`, read from the ELF by
 * `tools/dump-medius-ids.ts`, held by `tools/test/dumpMediusIds.test.ts`; the names at
 * desktop@be557831:server/horizon-server/RT.Common/Types.cs:794-795). Sources: the retail decompilation
 * (`socom2_game.elf.decomp.c`, `D:L<n>`, `FUN_<addr>`), cited, never pasted; our Horizon at the `ref/desktop` pin, evidence
 * of the message's shape, not of Sony's server. Reading level, pending review.
 *
 * - **The request** (`FUN_002f1240` D:L192307-192340): 0x1c bytes, zeroed (D:L192336) -- the MessageID empty -- and
 *   +0x18 the world id `DAT_0066a538` (D:L192337), the room the client joined (`FUN_002e3790`, kept from the room list's
 *   record), posted by `FUN_0064af78` (D:L561961-561976, the length 0x1c) with the callback `FUN_002f13f0`. The client
 *   posts it only for a room whose record it holds (D:L192313-192314), at most once every 10 s and one at a time
 *   (D:L192307-192308, D:L192315): the cadence is the client's; the server bounds it no more than the door's request rate
 *   (HARD-FLOOD, `limits.ts`), as Horizon bounds it not at all.
 * - **The reply** (one 0xd0-byte row each, `FUN_0064d130` D:L563537-563543), read by `FUN_002f13f0`
 *   (D:L192348-192437): the status +0x18 (Success only, D:L192365), the account +0x1c (the row's key, D:L192378), the
 *   name +0x20 (kept with the row when it is new, `FUN_002f2d90` D:L192408), the online state +0x40..+0xcb (the status,
 *   the two world ids, the lobby's and the game's names, D:L192382-192403), the end of the list +0xcc (D:L192411).
 * - **Horizon** (desktop@be557831:server/horizon-server/Server.Medius/Medius/MLS.cs:2952-2998): a logged-in sender only
 *   (:2955-2960); the request's world id **not read** -- the sender's current channel answered (:2962); none, one
 *   NoResult row ending the list (:2963-2970); else a Success row per connected client of the channel with its id, name
 *   and online state (its status, its game's and channel's names and ids, -1 for none; :2974-2989), the last ending the
 *   list (:2991-2992).
 *
 * PROFILE-PRIVACY (W18.R4): the list answers the asker's own room only, so every row is a roommate's, whose whereabouts
 * the rule shows him (`seesWhereabouts`, `playerInfo.ts`); the online state is each row's whole.
 */
import type { OnlineState } from './clans';
import { PLAYER_STATUS } from './clans';
import { roomPresence } from './ladder';
import { LOBBY_STATUS, type LobbyPlayer, type RoomService } from './lobby';

/** The pair (Lobby ids at the pin, `RT.Common/Types.cs:794-795`), the request's length (`FUN_0064af78` D:L561971) and the reply's (`FUN_0064d130` D:L563542). */
export const ROOM_PLAYER_MESSAGES = [
  { op: 'list', request: 'Lobby 0xdc', length: 0x1c, reply: 'Lobby 0xdd', replyLength: 0xd0 },
] as const;

/** The request (+0x18 the world id, `FUN_002f1240` D:L192337). */
export interface RoomPlayerListRequest { mediusWorldId: number }

/** A reply row as `FUN_002f13f0` reads it: the status +0x18, the account +0x1c, the name +0x20, the online state +0x40, the end +0xcc. */
export interface RoomPlayerEntry { status: number; accountId: number; accountName: string; onlineState: OnlineState; endOfList: boolean }

/**
 * ROOM_PLAYER_LIST_OTHER_WORLD_READING (research 268 §3.2): the answer to an asker in no room, or asking a world he is not
 * in -- one NoResult row ending the list, Horizon's answer to a sender with no channel
 * (desktop@be557831:server/horizon-server/Server.Medius/Medius/MLS.cs:2963-2970). Horizon reads no world from the request
 * and answers the sender's own channel (:2962), so it never names another room's players; the port reads the world the
 * client sends (`DAT_0066a538`, `FUN_002f1240` D:L192337) and answers it only when it is the asker's room, as a stranger
 * to it is answered. The client reads Success alone and draws what it holds on any other status (`FUN_002f13f0`
 * D:L192365, D:L192428-192431). What Sony's server answered for another room is unread. Settles: ONL-32's transcript of
 * a player list asked from a room. [reading]
 */
export const ROOM_PLAYER_LIST_OTHER_WORLD_READING = 'no room, or not the asker\'s: one NoResult row ending the list' as const;

/**
 * ROOM_PLAYER_ONLINE_STATE_READING (research 268 §3.2): a row's online state -- the room service's seat (`roomPresence`,
 * `ladder.ts`, as `LADDER_ONLINE_STATE_READING` and `FRIEND_ONLINE_STATE_READING`): seated in a game InGameWorld (3) with
 * the game's id and name, else InChatWorld (2); the room's id and name with both. Horizon answers each client's session
 * status and its channel's and game's names and ids, -1 for none (MLS.cs:2980-2987). Every row is a member of the room,
 * so the port's "in no room" narrowing never arises here. Settles: ONL-32's transcript of a player list with a member in a
 * game. [reading]
 */
export const ROOM_PLAYER_ONLINE_STATE_READING = 'the room service\'s seat: in a game 3, else in the room 2' as const;

const NONE: RoomPlayerEntry = {
  status: LOBBY_STATUS.NoResult, accountId: 0, accountName: '',
  onlineState: { connectStatus: PLAYER_STATUS.Disconnected, lobbyWorldId: 0, gameWorldId: 0, lobbyName: '', gameName: '' }, endOfList: true,
};

/** What the list reads of the room service: the asker's room, its members with the names their sessions joined with, and each one's seat. */
export type RoomPlayerWorld = Pick<RoomService, 'roomOf' | 'gameOf' | 'game' | 'channelList' | 'lobbyView'>;

/**
 * GetLobbyPlayerNames_ExtraInfo for `asker`: the world asked his room -- a Success row per member in the order they joined
 * (Horizon's channel's clients, MLS.cs:2974), each with its online state (`ROOM_PLAYER_ONLINE_STATE_READING`), the last
 * ending the list; any other world, or no room, `ROOM_PLAYER_LIST_OTHER_WORLD_READING`.
 */
export function roomPlayerList(rooms: RoomPlayerWorld, asker: LobbyPlayer, req: RoomPlayerListRequest): RoomPlayerEntry[] {
  const mine = rooms.roomOf(asker.accountId);
  if (mine === null || mine !== req.mediusWorldId) return [{ ...NONE, onlineState: { ...NONE.onlineState } }];
  const players = rooms.lobbyView().rooms.find((r) => r.mediusWorldId === mine)?.players ?? [];
  if (players.length === 0) return [{ ...NONE, onlineState: { ...NONE.onlineState } }];
  const presence = roomPresence(rooms);
  return players.map((p, i) => ({
    status: LOBBY_STATUS.Success, accountId: p.accountId, accountName: p.name,
    onlineState: presence(p.accountId) ?? { ...NONE.onlineState },   // a member is in the room: never null
    endOfList: i === players.length - 1,
  }));
}
