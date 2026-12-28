import { FIRST_RELEASE_MAPS as CREATE_GAME_MAP_NUMBERS } from '@s2u/ui';
import { explicitPlaylist, validRotation, type MapRotation } from '../../match/src/playlist';
/**
 * SVC-06: the briefing rooms and the game list, the service side (research 154; the shape R6 ruled: inside the match
 * server's process). Nine request/response pairs the retail client sends between SOCOM II ONLINE's BRIEFING ROOMS and a
 * game's lobby, each answered with the fields the client's reader takes:
 *
 * | op | request (builder) | the client's caller and reader |
 * |---|---|---|
 * | channelList | Lobby 0xec ChannelList_ExtraInfo0, 0x1a (`FUN_0064b098`) | `FUN_002e3aa0` asks page 1 of 999; `FUN_002e3b00` reads each 0xed entry |
 * | createChannel | LobbyExt 0x00 CreateChannel1, 0x94 (`FUN_00648840`) | `FUN_002ed740`, entering a room; `FUN_002ed850` reads 0x22 |
 * | findWorldByName | Lobby 0x37, 0x6c (`FUN_00648fb8`) | `FUN_002ed850` on ChannelNameExists; `FUN_002ed9c0` reads 0x38's id at +0x44 |
 * | joinChannel | Lobby 0x25 JoinChannel, 0x4c (`FUN_00648a08`) | `FUN_002ee290`; `FUN_002ee3a0` reads 0x26 |
 * | setGameListFilter | Lobby 0x4e SetGameListFilter0, 0x34 (`FUN_00649960`) | `FUN_002efc80` (the room's lobby-world filter), `FUN_002f8e50` (AUTOPLAY) |
 * | clearGameListFilter | Lobby 0x50 ClearGameListFilter0, 0x2c (`FUN_00649a00`) | `FUN_002f8fd0` (AUTOPLAY), `FUN_002f83b0` |
 * | gameList | Lobby 0xea GameList_ExtraInfo0, 0x1a (`FUN_0064b008`) | `FUN_002e2920` asks page 1 of 256; `FUN_002e2b00` reads each 0xeb entry |
 * | createGame | Lobby 0xf4 CreateGame1, 0xd0 (`FUN_006485b8`) | `FUN_002edda0` (CREATE GAME's SQUARE); cbCreateGame `FUN_002ee090` reads 0x1e |
 * | joinGame | Lobby 0xf3 JoinGame, 0xc4 (`FUN_006488f8`) | `FUN_002eda60` (JOIN / WATCH GAME); `FUN_002edba0` reads 0x24 |
 *
 * Entering a room the client also posts Lobby 0x49 UpdateUserState (JoinedChatWorld; no reply) and Lobby 0x86
 * VersionServer (`FUN_002efc80` D:L191637-191661): neither is the room service's (research 154 §2). BACK's two leaves
 * (`leaveGame`, `leaveRoom`) are the bridge's calls and the endpoint's `/lobby/leave-game` and `/lobby/leave-channel`.
 *
 * GAME DETAILS sends nothing: `FUN_002e1f20` (D:L183973-184130) draws the selected list record's GameStats. GameInfo0
 * (Lobby 0x33, `FUN_00648dd0` D:L560885-560905) is registered but no caller in r0001 reaches its builder; `game(id)`
 * serves the bridge instead. The rooms are configuration and the games live with their hosts: nothing here outlives a
 * restart, as a Medius server's worlds do not (research 154 §5); SVC-04's store is not used. This module never logs.
 * SA-21 (the server split; SA.R21 (c) as amended): a game placed on a host outlives central's restart, so its
 * descriptor (`descriptor`: the record, its passwords as salted hashes, its banned accounts) is kept by the caller on the
 * game's split row, told each change (`RoomServiceOptions.onDescriptor`). A game's passwords are kept as salted hashes
 * only (`GamePassword`), in memory too, and every join compares one (the seat's ruling 1).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { RESPAWN_RULES_ENABLED } from '../../viewer/src/net/protocol';
import { bansLeaveEverySlot, hasBans, isRoomBans, type RoomBans } from '../../viewer/src/roomBans';
import { BRIEFING_ROOMS_LISTED_ADAPTATION, ROOM_PLAYER_COUNT_PLACEHOLDER, briefingRoomDisplayName, listedBriefingRooms } from './rooms';
import { capName, isLobbyId, type LiveMember } from './lobbyData';
import { isGuestId } from './guestId';
import { CROSSROADS_XMAS, MAP_VARIANTS, mapDisplayName, mapVariantLabel, type MapVariant } from '@s2u/archive/mapNames';
import type { ReportedGame } from './controlLink';

/**
 * SA-21 (the seat's ruling 1; product track): a game's password as kept -- a random salt of its own and the password's
 * HMAC-SHA-256 under it, both hex (`GAME_PASSWORD_HASH_ADAPTATION`). Never the plaintext: a placed game's descriptor goes
 * to the store and so to the owner's bucket (Litestream). Null: no password.
 */
export interface GamePassword { salt: string; hash: string }

/**
 * An adaptation (SA-21; the seat's ruling 1 left the scheme to the builder): HMAC-SHA-256 under a 16-byte random salt a
 * password. A game's password is up to 32 characters, lives as long as its game and is checked at each join on the
 * thread that ticks the rooms; a slow hash (scrypt) would cost a stall at every join and still not keep a short password
 * from a search -- the bucket's access is what keeps it. The salt keeps two games' equal passwords apart. The review's
 * F1: the password's UTF-16LE code units are hashed (lossless, so two passwords hash alike exactly when the old string
 * compare called them equal); UTF-8 would turn every lone surrogate into U+FFFD and match strings the compare told apart.
 */
export const GAME_PASSWORD_HASH_ADAPTATION = 'HMAC-SHA-256 of the UTF-16LE code units under a 16-byte random salt a password' as const;

/** SA-21: a password kept as its salted hash (`GamePassword`); null for none (`''`). */
export function hashGamePassword(plain: string): GamePassword | null {
  if (plain === '') return null;
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: createHmac('sha256', Buffer.from(salt, 'hex')).update(Buffer.from(plain, 'utf16le')).digest('hex') };
}

/** SA-21: whether `given` is the password `kept` holds (its hash under its salt), compared in constant time. */
export function gamePasswordMatches(kept: GamePassword, given: string): boolean {
  const got = createHmac('sha256', Buffer.from(kept.salt, 'hex')).update(Buffer.from(given, 'utf16le')).digest();
  const want = Buffer.from(kept.hash, 'hex');
  return want.length === got.length && timingSafeEqual(got, want);
}

/** `MediusCallbackStatus` as our Horizon numbers it (desktop@be557831 `RT.Common/Types.cs:92-137`). */
export const LOBBY_STATUS = {
  Success: 0, NoResult: 1, Fail: -966, InvalidPassword: -978, GameNotFound: -977, ChannelNotFound: -976,
  GameNameExists: -975, ChannelNameExists: -974, GameNameNotFound: -973, PlayerBanned: -972, WorldIsFull: -948,
  NumGameWorldsPerLobbyWorldExceeded: -945,
} as const;

/**
 * The fields' widths in bytes (`Constants.cs:17-23`: WORLDNAME, LOBBYNAME, LOBBYPASSWORD, GAMENAME, GAMEPASSWORD,
 * GAMESTATS), which the builders terminate at width - 1 (`FUN_0064f3d8`): the room name +0x30:64 and password +0x70:32
 * of CreateChannel1 (`FUN_00648840` D:L560681-560682), the world name +0x26:64 of FindWorldByName (`FUN_00648fb8`
 * D:L560963), the password +0x30:32 of JoinGame (`FUN_006488f8` D:L560712); the reply's GameStats +0x8c:256.
 */
export const LOBBY_WIDTHS = { lobbyName: 64, lobbyPassword: 32, gameName: 64, gamePassword: 32, gameStats: 256, worldName: 64 } as const;
/** GameStats travels as 256 bytes of hex in the JSON (a browser adaptation of the fixed binary field). */
export const GAME_STATS_HEX_LENGTH = LOBBY_WIDTHS.gameStats * 2;

/** `MediusWorldStatus` (`Types.cs:369`). */
export const WORLD_STATUS = { Inactive: 0, Staging: 1, Active: 2, Closed: 3, PendingCreation: 4, PendingConnectToGame: 5 } as const;
/** `MediusWorldSecurityLevelType` (`Types.cs:399`); the list's PASS column reads bit 0 (`FUN_002e2ce0` D:L184453-184458). */
export const SECURITY_LEVEL = { None: 0, PlayerPassword: 1, Closed: 2, SpectatorPassword: 4 } as const;
/** `MediusJoinType` (`Types.cs:279`): JoinGame's +0x2c, 1 when the player watches (`FUN_002eda60` D:L190376-190377). */
export const JOIN_TYPE = { Player: 0, Spectator: 1 } as const;
/** `MediusGameListFilterField` (`Types.cs:379`), the fields a game record answers. */
export const FILTER_FIELD = {
  PlayerCount: 1, MinPlayers: 2, MaxPlayers: 3, GameLevel: 4, PlayerSkillLevel: 5, RulesSet: 6, GenericField1: 7,
  GenericField2: 8, GenericField3: 9, LobbyWorldId: 10,
} as const;
/** `MediusComparisonOperator` (`Types.cs:429`). */
export const COMPARISON = { LessThan: 0, LessThanOrEqual: 1, EqualTo: 2, GreaterThanOrEqual: 3, GreaterThan: 4, NotEquals: 5 } as const;
/** FindWorldByName's +0x68: 1 the room search (`FUN_002ed850` D:L190297), 0 the game search (`FUN_002ee090` D:L190632). */
export const FIND_WORLD_TYPE = { Game: 0, Lobby: 1 } as const;

/** The nine pairs (SVC-02's table for SVC-06): the ids `tools/dump-medius-ids.ts` reads, the lengths the builders post. */
export const LOBBY_PAIRS = [
  { op: 'channelList', request: 'Lobby 0xec', length: 0x1a, reply: 'Lobby 0xed', builder: 'FUN_0064b098 D:L562005-562024' },
  { op: 'createChannel', request: 'LobbyExt 0x00', length: 0x94, reply: 'Lobby 0x22', builder: 'FUN_00648840 D:L560671-560695' },
  { op: 'findWorldByName', request: 'Lobby 0x37', length: 0x6c, reply: 'Lobby 0x38', builder: 'FUN_00648fb8 D:L560955-560976' },
  { op: 'joinChannel', request: 'Lobby 0x25', length: 0x4c, reply: 'Lobby 0x26', builder: 'FUN_00648a08 D:L560746-560767' },
  { op: 'setGameListFilter', request: 'Lobby 0x4e', length: 0x34, reply: 'Lobby 0x4f', builder: 'FUN_00649960 D:L561320-561340' },
  { op: 'clearGameListFilter', request: 'Lobby 0x50', length: 0x2c, reply: 'Lobby 0x51', builder: 'FUN_00649a00 D:L561343-561363' },
  { op: 'gameList', request: 'Lobby 0xea', length: 0x1a, reply: 'Lobby 0xeb', builder: 'FUN_0064b008 D:L561983-562002' },
  { op: 'createGame', request: 'Lobby 0xf4', length: 0xd0, reply: 'Lobby 0x1e', builder: 'FUN_006485b8 D:L560570-560595' },
  { op: 'joinGame', request: 'Lobby 0xf3', length: 0xc4, reply: 'Lobby 0x24', builder: 'FUN_006488f8 D:L560698-560743' },
] as const;

/** One briefing room as the server configures it. */
export interface RoomConfig {
  name: string;
  maxPlayers: number;
  /** Empty: an open room (SecurityLevel 0); else the room's password and SecurityLevel 1 (Channel.cs:57). */
  password: string;
  /**
   * The 0xed entry's GenericField1 (+0x28). The client draws the low four bits as the ELIGIBLE RANKS icons, every
   * icon when they are 0 (`FUN_002e3cc0` D:L185010-185046), and sorts the rooms by the high half (`FUN_002e3f80`).
   * Bit n-1 admits rank tier n, every tier when the four are 0 (SVC-14a's layout, `ROOM_RANK_BITS`); a join is judged
   * by them (`rankAdmitsRoom`, SVC-14). SA-17: the briefing rooms' is `BRIEFING_ROOM_GENERIC_FIELD1_PLACEHOLDER`, 0.
   */
  genericField1: number;
  /** SA-17 (SA.R4): the region a game created in the room is placed in (`rooms.ts` `roomRegion`); absent, none (any host). */
  region?: string;
}

/**
 * SA-17 (SA.R4; research 342 §4): the room set is the briefing rooms of `rooms.ts` -- the disc table's eight regional
 * rooms, in its order, no test room. It replaces OT.R17's OC-4 (Horizon's default "Alpha".."Delta", MaxPlayers 64:
 * `HORIZON_DEFAULT_ROOMS`, retired), which SA.R4 supersedes. Made in code, not configuration. SA-54 ROOMS-LISTED (an
 * adaptation, the owner 2026-10-21): which of the eight are listed is configuration, `CENTRAL_BRIEFING_ROOMS`
 * (`BRIEFING_ROOMS_LISTED_ADAPTATION`, US CENTRAL by default; RoomServiceOptions `listed`).
 */
export {
  BRIEFING_ROOMS, BRIEFING_ROOM_GENERIC_FIELD1_PLACEHOLDER, BRIEFING_ROOM_LIMIT_READING, BRIEFING_ROOM_NAMES_READING,
  BRIEFING_ROOMS_LISTED_ADAPTATION, BRIEFING_ROOMS_SETTING, ROOM_PLAYER_COUNT_PLACEHOLDER, briefingRoomsSetting,
  listedBriefingRooms, roomRegion,
} from './rooms';

/**
 * The first room's world id: central's own choice -- the client keeps a room only for an id from 0 (`FUN_002e3b00`
 * D:L184914) and only carries it back (JoinChannel +0x28, CreateGame1's GenericField1, D:L190576), so any id from 0
 * reads the same (research 342 §4, R161.2); the rooms are numbered from it in the table's order. 1 is kept from SVC-06,
 * where it was Horizon's counter after its simulated "Channel 1" (`Channel.cs:20, :47`, `DbController.cs:2396-2404` at
 * desktop@be557831); SA-17 re-cites it. [reading]
 */
export const ROOM_WORLD_ID_FIRST_READING = 1;

/**
 * CreateChannel1 naming a room the set does not hold. Horizon would make a channel of the name (`MLS.cs:3117-3131`,
 * for its own CreateChannel, LobbyExt 0x14: it has no handler for the 1.50 client's LobbyExt 0x00); the room set is the
 * server's (OT.R17), so none is made, and the client shows "Cannot join this room. Please try another." for any failure
 * but ChannelNameExists (`FUN_002ed850` D:L190300-190306, S:0x3f4780). [placeholder]
 */
export const NEW_ROOM_STATUS_PLACEHOLDER: number = LOBBY_STATUS.Fail;

/**
 * JoinChannel into a room at its MaxPlayers. Horizon never refuses one (`MLS.cs:3136-3198`); the client's failure text
 * is "Cannot join room. It may be full. Please try another." (`FUN_002ee3a0` D:L190717-190724, S:0x3f49a0), and
 * WorldIsFull is the code Horizon answers a full game with (`MediusManager.cs:335-342`). [reading]
 */
export const ROOM_FULL_STATUS_READING: number = LOBBY_STATUS.WorldIsFull;

/**
 * FindWorldByName finding no world of the name: the client only tells success from failure (`FUN_002ed9c0`
 * D:L190336-190342 -> "Cannot join this room right now", S:0x3f47c0); Horizon has no handler. The codes are the Medius
 * names for each kind (`Types.cs:94`, `:97`). [reading]
 */
export const FIND_WORLD_NOT_FOUND_READING = { game: LOBBY_STATUS.GameNameNotFound, lobby: LOBBY_STATUS.ChannelNotFound } as const;

/**
 * The FilterID SetGameListFilter0 answers: the field. A session holds one filter per field and a new one replaces it.
 * Read from AUTOPLAY, which sets field 1 (`FUN_002f8e50` D:L197547-197550) and clears FilterID 1 (`FUN_002f8fd0`
 * D:L197617-197618); Horizon numbers each session's filters from 0 instead (`ClientObject.cs:535`). [reading]
 */
export const FILTER_ID_READING: 'field' | 'session-counter' = 'field';

/**
 * How a filter compares: the game's field `<op>` the baseline, so AUTOPLAY's (PLAYER_COUNT >= 1) keeps the games
 * with players, as its own pass then wants (it picks a game with a non-zero player count, `FUN_002f8fd0`
 * D:L197630-197635). Horizon compares
 * `baseline <op> field` (`GameListFilter.cs:23-37`, `Extensions.cs:21-33`), which would keep the games of at most one
 * player. [reading]
 */
export const FILTER_COMPARISON_READING: 'field-op-baseline' | 'baseline-op-field' = 'field-op-baseline';

/**
 * The lobby-world filter the client sets on entering a room (field 10, operator 0, baseline 0: `FUN_002efc80`
 * D:L191655-191656): it keeps the games created in the session's room (CreateGame1's GF1 is the room, D:L190576), its
 * operator and baseline unread -- read literally, `id < 0` would keep none. A session in no room keeps every game.
 * Horizon compares the game's own id (`GameListFilter.cs:32`). [reading]
 */
export const LOBBY_WORLD_FILTER_READING: 'session-room' | 'literal' = 'session-room';

/**
 * The default maps -- what CREATE GAME offers (OT.R16, the owner 2026-10-04: "FF/VIG/CROSSROADS (the rest are disabled
 * for the first release)"; OT.R32, H90: "the rules we impose now are just the supported ff/vig/crossroads maps and only
 * standard rule for now"; OT.R45, the owner 2026-10-12: "Include NIGHT STALKER in the default list of 3 maps to now
 * make it 4"): Frostfire MP2, Night Stalker MP7, Vigilance MP51, Crossroads MP72 -- the archives whose `mission.rdr`
 * `description` names them (`@s2u/archive` `listMaps`, its test `mapIndex.test.ts`; research 36 §0), in stem order (a
 * set: CREATE GAME draws its rows in `missionlist.rdr`'s order, `@s2u/ui` `availableMissionRows`). The name is kept
 * (MAPS-4): it is still the release's list, and every reader -- this lobby, `loadoutHttp.ts`, `@s2u/ui`'s twin and the
 * page's loadout missions -- is on it. A created game, and any world report naming a map, is refused on any other map
 * whatever the server's `MAPS` allowlist says (empty included); the allowlist can narrow the four, never widen them.
 * The match server's own maps' rooms are not bounded by it: they play the served set (`server.ts` `playedMaps`; OT.R45:
 * "the default list is what CREATE GAME offers, not a wall"). A deviation from the original's play list, the owner's,
 * on every host (OT.R58, the owner 2026-10-16: "limit create match map list to 4 maps
 * (frostfire/crossroads/vig/nightfire)"): the four are narrowed by the maps the server plays (`RoomServiceOptions.offered`,
 * NB-7's served rule -- central's on every start since LATER 66 retired its setting), never widened; until OT.R58 the
 * served offer listed every map the server plays (OT.R50). The test room and the forge keep every map: neither reads
 * this list. V13-2 / V13-3 (OT.R58 amended by the owner 2026-11-07, plan V13.R1): six -- MP12 The Ruins (V13-2) and MP1 Blizzard (V13-3) join,
 * both DEMOLITION (`missionlist.rdr` TYPE 2). DF-14 (OT.R58 amended a second time by the owner's word of 2026-11-08, the DF plan's DF.R1, pending
 * his confirmation at the merge, H429): eight -- MP6 Desert Glory and MP71 Fish Hook join, both EXTRACTION (TYPE 4).
 * A respawn game plays RESPAWN on every one of them since MISSION OT.R282 (`playedRules`; until then on SUPPRESSION's maps
 * and Desert Glory alone, OT.R137). **One source**: the stems are `@s2u/ui`'s CREATE GAME numbers (`createGameCommands.ts`), never a
 * second list (`firstReleaseMaps.test.ts` holds it).
 */
export const FIRST_RELEASE_MAPS = CREATE_GAME_MAP_NUMBERS.map((n) => `MP${n}` as const) as readonly `MP${(typeof CREATE_GAME_MAP_NUMBERS)[number]}`[];

/**
 * OT.R16 / OT.R32: a game naming a map outside FIRST_RELEASE_MAPS, or one the server does not offer (`MAPS`), is
 * refused. The original has no such refusal; cbCreateGame names -975 alone and raises MP_MEDIUS_JOIN_GAME_FAILURE for
 * any other status (`FUN_002ee090` D:L190605-190614), which `dlgCreateGame.rdr`'s `create_game_failure` draws as UIMnLOC
 * #295 "Create Game Failed!" and returns to the briefing room (`tools/dump-dialogs.ts --dialog dlgCreateGame.rdr`) --
 * the screen the original shows for a refused create; MediusFail is the nearest status that reaches it. [placeholder]
 */
export const MAP_NOT_OFFERED_STATUS_PLACEHOLDER: number = LOBBY_STATUS.Fail;

/**
 * The games a room holds at once; the next CreateGame1 gets NumGameWorldsPerLobbyWorldExceeded (`Types.cs:125`). The
 * client asks for 256 a page (`FUN_002e2920` D:L184291-184292), the only bound the original shows. [placeholder]
 */
export const GAMES_PER_ROOM_PLACEHOLDER = 256;

/**
 * The games one account hosts at once; its next CreateGame1, once it passes every check, leaves the one before --
 * handed on to its next player, or ended with none (its seats and its name freed; SVC-07b, `RoomService.hostGone`). Horizon sets no limit (`MediusManager.cs:241-314`: a connected host keeps every name it
 * made); the client is in one game at a time -- its create is followed by its own JoinGame (cbCreateGame `FUN_002ee090`
 * D:L190638, event 0xf) and it leaves the game's lobby before it creates again -- so one is all the client uses. The
 * bound keeps one account from taking a room's GAMES_PER_ROOM_PLACEHOLDER (SVC-23's abuse limits). [placeholder]
 */
export const GAMES_PER_HOST_PLACEHOLDER = 1;

/**
 * The password a watcher's JoinGame (join type 1) is checked against. The client sends SpectatorGamePassword when it
 * watches (`FUN_002eda60` D:L190376-190395), and CreateGame1 carries an empty spectator password whenever spectators
 * are off (`FUN_002edda0` D:L190545-190547); Horizon checks every join against the game's password
 * (`MediusManager.cs:327`). Read: the spectators' password when the game has one, else the game's, so an empty
 * spectator password never opens a private game. [reading]
 */
export const SPECTATOR_PASSWORD_READING: 'spectator-else-game' | 'game' = 'spectator-else-game';

/**
 * WATCH-JOIN W1 (web research 314 §2.2, §7 item 1): the security level a game carries, at its create and in every record
 * the list serves -- `SECURITY_LEVEL.SpectatorPassword` (4) when its spectator password is non-empty, beside
 * `SECURITY_LEVEL.PlayerPassword` (1) when its game password is. The client reads the bits: a watch asks
 * `GameHasSpectatorPassword`, the listed record's +0x40 & 4 (`FUN_002f8d50` D:L197495), and opens the keyboard on
 * SpectatorGamePassword (`dlgMPBriefingRoom.rdr`'s `aux_join_game`); a join asks `GameHasPassword`, & 1
 * (`FUN_002f8dd0` D:L197521). So the services that served the list set bit 4 for a game created with a spectator
 * password; the services' own writer is not on the client's side of the wire. Settles: ONL-32's transcript of the list
 * row of a game created with a spectator password, with both, and with neither. [reading]
 */
export const SPECTATOR_PASSWORD_SECURITY_BIT_READING = '4 with a non-empty spectator password, beside 1 for a game password' as const;

/**
 * WATCH-JOIN W2 (web research 314 §3.2, §7 item 2): who bounds a watcher. The host's world report sends MaxPlayers as
 * `MaxPlayersValve` + `MaxSpectatorsValve` (`FUN_002ef590` D:L191354-191363), so the services know the sum; the host
 * refuses a watcher when its spectators are at its own `MaxSpectatorsValve` (S:0x3f2680, 8 when absent: `FUN_002bc620`
 * D:L161395-161401), the reply's side 4 and reason 2 (D:L161414-161415), which the joiner shows as "Too many spectators"
 * (S:0x3f24b0; `FUN_002b9150` D:L159206-159227) through MP_EJECT_SPECTATOR. Read: the services bound a watcher by the
 * MaxPlayers sum only (`joinGame`), and the match room refuses one past its `maxSpectators` -- GameStats byte 4, the
 * host's valve (`bridge.ts`) -- with `TOO_MANY_SPECTATORS` (`room.ts` `hello`). Research 154 §6's departure (a watcher
 * refused WorldIsFull at the slots) is retired by it. The original services' own test of a watcher against the split is
 * unread. Settles: ONL-32's transcript of a WATCH GAME of a game whose spectator slots are full and whose players are
 * not. [reading]
 */
export const WATCH_SLOTS_HOST_REFUSAL_READING = 'the services bound the players and spectators together; the host refuses a watcher past its MaxSpectatorsValve, reason 2' as const;

/**
 * The largest PageSize a list request may ask: 999, the most the client asks (the rooms, `FUN_002e3aa0` D:L184891;
 * AUTOPLAY's games, `FUN_002f8ed0` D:L197581; the briefing room's games ask 256, D:L184292); PageID and PageSize are
 * 16-bit fields. The endpoint refuses a page past it (400); what the original servers allowed is not known. [reading]
 */
export const PAGE_SIZE_MAX_READING = 999;

/**
 * The RulesSet bits the host's world report carries (`FUN_002ef590` D:L191375-191384, the same as `FUN_002ef9f0`
 * D:L191496-191512): bit 1 when `mp_allow_respawn` (S:0x3f4b30) is on, bit 0 when `mp_friendly_fire` (S:0x3f4b50) is.
 * CreateGame1 sends 0 (`FUN_002edda0` D:L190575): the rules come with the report.
 */
export const RULES_SET = { FriendlyFire: 1, AllowRespawn: 2 } as const;

/**
 * OT.R21 (the owner, 2026-10-05: "the game type should be fixed on the original, respawn to be supported at a future
 * date"): a create or a world report whose RulesSet asks for respawn (`RULES_SET.AllowRespawn`) is refused outside the
 * server-owned development capability (RSP-9, research 355). The original
 * has no such refusal; cbCreateGame draws any failure but GameNameExists as MP_MEDIUS_JOIN_GAME_FAILURE (`FUN_002ee090`
 * D:L190605-190614), the nearest it shows, and a world report has no reply at all. [placeholder]
 */
export const RESPAWN_REFUSED_STATUS_PLACEHOLDER: number = LOBBY_STATUS.Fail;

/**
 * RANK_GATE_ON_SERVER_ADAPTATION (SVC-14, W10.R3; web research 261 §10): where the rank gate runs. The original judges on
 * the client alone, before any request goes out: BRIEFING ROOMS' `join_room` asks `CanJoinRoom` (`FUN_0027d690` ->
 * `FUN_002e34e0` D:L184705-184712) and shows #50 when it answers 0 (research 161 §5's reading, not re-read here); a listed game's `aux_join_game`
 * asks `GameRejectsRank` (`FUN_002f8bc0` D:L197421-197429 -> `FUN_002e3490` D:L184663-184668) and shows #525 when it
 * answers 1 -- both by the tier `FUN_002eae20` gives the console's own position and total (D:L188906-188931). Neither
 * Medius server judges a rank (our Horizon at the pin: JoinChannel refuses a missing channel and a wrong password only,
 * `desktop@be557831 MLS.cs:3136-3198`; JoinGame a banned account in the handler, `MLS.cs:2834-2872`, then a game not
 * found, a wrong password and a full game in the manager, `Medius/MediusManager.cs:319-342`). The services judge the same
 * rule by the stored position (`RoomServiceOptions.rankTier`, SVC-13's `LadderService.tier`), so a page cannot talk its
 * way past a gate: a browser adaptation of where the check runs, with the original's rule. The host's own join is not
 * judged -- it follows his create, with no `GameRejectsRank` (research 165 R165.10). Whom it judges is the original's,
 * not the adaptation's (WATCH-JOIN W8, web research 314 §3.2): `aux_join_game` asks `GameRejectsRank` for a player's join
 * only (`JoinAsSpectator == 0 AND GameRejectsRank`, `dlgMPBriefingRoom.rdr`; `tools/test/onlineDialogs.pinned.json` line 4571, research 314's P:L4571), so a
 * game's rank gate judges join type 0 and admits a watcher of any tier.
 */
export const RANK_GATE_ON_SERVER_ADAPTATION = 'the original client rule, judged on the server from the stored position' as const;

/**
 * SESSION_ROOM_RESTORED_AT_CREATE_ADAPTATION (LATER 1047; the OPS lane, product track -- the main controller's ruling,
 * 2026-11-15): central keeps a lobby session's room in memory only, while the account's session and ticket survive its
 * restart, so a page that sat in a room across the restart still sends the room id it kept as CREATE GAME's GF1. A
 * restart has no original. A session with NO room whose create names a room this service lists is put back into that
 * room through `joinChannel` itself (the room exists, the rank admits the player, the room is not full), and the create
 * runs on as before; a passworded room is not re-entered (the create carries no room password), and a session in another
 * room is refused as before. What it gives up: a page could create a game in a listed, open room without a JoinChannel
 * first -- it skips nothing joinChannel would refuse (the same gates), and the member list gains it exactly as a join would.
 */
export const SESSION_ROOM_RESTORED_AT_CREATE_ADAPTATION = 'a roomless session is joined, through joinChannel, to the listed open room its create names' as const;

/**
 * The texts the original shows for a rank refusal, UIMnLOC ids: #525 when `GameRejectsRank` answers 1 in
 * `dlgMPBriefingRoom`'s `aux_join_game` (re-read at the disc: `tools/dump-dialogs.ts --msg-users 525 525`); #50 in
 * `dlgWorldOfSOCOM`'s JOINING strip when `CanJoinRoom` answers 0 (also its text for a room not found) -- research 161
 * §5's reading, not re-read here: no dialog names #50 and `join_room`'s binding lists no message id, so where #50 is
 * drawn is still to settle. Neither is a status: no request is sent (web research 261 §10).
 */
export const RANK_REFUSAL_MESSAGES = { game: 525, room: 50 } as const;

/**
 * GAME_BAN_LIFE_PLACEHOLDER (SVC-23e; research 264 section 4): how long `banFromGame`'s refusal lasts -- the game's life,
 * the ban held on the game's record and gone at `endGame` ("that game": the game-list game, whose id ends with it). The
 * original's refusal follows the victim's own MediusBanPlayer -- its account, the game's world and a field of 120 whose
 * unit is not read (`FUN_002f95f0` D:L197800-197804; research 263 section 5.2) -- answered by Sony's server, which no
 * capture holds; the world outlives a match (research 179 section 6.4). Our Horizon names MediusBanPlayer and handles
 * none, and its JoinGame refuses only an account banned by name and MAC in its database -- a ban of every game that no
 * game's end clears, answered MediusFail, not -972 (desktop@be557831 `Server.Medius/Medius/MLS.cs:2845-2860`,
 * `Server.Database/DbController.cs:712-735`). Settles: ONL-32's transcript of a removed player's rejoin, or the recomp's
 * vote run (the 120's unit).
 */
export const GAME_BAN_LIFE_PLACEHOLDER = 'the game' as const;

/**
 * The status the services answer a join refused by rank (`RANK_GATE_ON_SERVER_ADAPTATION`). The original sends no such
 * join and no `MediusCallbackStatus` names a rank (`desktop@be557831 RT.Common/Types.cs:92-137`), so no status of the
 * original exists to copy: MediusFail, the status our Horizon answers a join it refuses for its player (the banned
 * account, `MLS.cs:2852-2859`). The console's readers draw it as any failure -- JoinGame's MP_MEDIUS_JOIN_GAME_FAILURE
 * (#441: `FUN_002edba0` D:L190425-190438, S:0x3f48a0), JoinChannel's MP_MEDIUS_JOIN_ROOM_FAILURE "Cannot join room. It
 * may be full. Please try another." (`FUN_002ee3a0`, S:0x3f4760, S:0x3f49a0) -- not #525 or #50, which a page shows
 * only by its own check (the page holds no tier yet: the ui package's `gameLobbyCommands.ts`, research 165 §6).
 * Settles: nothing of the original's server; a status the page maps to #525 / #50, if the owner wants the original's
 * text from the server's refusal. [placeholder]
 */
export const RANK_REFUSED_STATUS_PLACEHOLDER: number = LOBBY_STATUS.Fail;

/**
 * The rank tier of an account off the ladder's board (`LADDER_ENTRY_OWNER`: one never rated; the banned):
 * 0. `FUN_002eae20` asked with the -1 position reads the console's own cached position and total (D:L188907-188910),
 * which change only on a Success answer to its position request (D:L189007-189011, D:L189134-189137) -- an account off
 * the board gets NoResult (`MLS.cs:1264-1271`; SVC-13) -- and on 0xd9's `PlayerTotal`, which no request reaches
 * (D:L189068-189071; research 261 §9.1). Both lie in the ELF's zero-filled data (0x44f7f8 and 0x44f800, past the third
 * load segment's file bytes), so a console never ranked holds total 0 and the function answers 0 (D:L188906,
 * D:L188910-188912). Tier 0 asks bit 31 (`1 << ((0 - 1) & 0x1f)`): every restricted room and game refuses it, an open
 * one admits it. A console answered once and dropped since keeps its last tier (D:L189007), which the server cannot
 * know: the port judges by the board as it stands. [reading]
 */
export const RANK_TIER_UNRANKED_READING = 0;

/**
 * The most players a game seats: the list's IN MAX is min(MaxPlayers - spectator slots, 16) (`FUN_002e2ce0`
 * D:L184423-184426), the game's two teams of eight (`FUN_002bc620`, the room's `TEAM_SIZE`).
 */
export const GAME_PLAYERS_MAX = 16;

/**
 * The lobby-cap fold's review, F1 (product track, an adaptation: the live view's count, LINK-1 and LIVE-1; the owner,
 * 2026-11-11 ~02:10Z: "put spectators as a small line BELOW the big right aligned X/Y, but only if there are
 * spectators"): `RoomService.lobbyLink`'s `players` is the people in player seats, its `watching` the watchers, never
 * the two together (`playerCount`, the room's players and watchers). The watchers are the live roster's (each seat's
 * watcher flag, LCM-3) when the game's host has reported one; else the game's own list's rule (`gameListColumns`,
 * `FUN_002e2ce0` D:L184417-184429): SPEC = min(count, GameStats byte 3), the players IN = count - SPEC, the watchers
 * min(SPEC, the slots, byte 4). Whether a host keeps byte 3 current is not confirmed, so the players are always capped at
 * the player seats (`playerSeats`, the row's IN MAX): a stale byte 3 never reads "18/16". The CPU seats are seated:
 * counted in `players` (a host's `players` counts them, `ReportedGame.bots`) -- the owner's choice (Scotho, in the main
 * controller's seat ~05:05Z 2026-11-11, relayed by 2f): "X includes bots (15/16 with one person); no separate bots line";
 * the 24/7 room's one person and 14 CPUs read 15/16. `liveBots` still says how many of them are CPUs (`/api/live`'s `bots`).
 */
export const LOBBY_LINK_SEATED_ADAPTATION = "players: everyone in a player seat, the CPUs too -- the count less the watchers (the roster's, else min(count, GameStats byte 3)) -- capped at the player seats; watching: the roster's, else min(that, byte 4)" as const;

/** The world statuses a host's report carries: staging or active by its state, closed at the end (`FUN_002ef590` D:L191397-191407). */
const REPORTED_STATUSES: readonly number[] = [WORLD_STATUS.Staging, WORLD_STATUS.Active, WORLD_STATUS.Closed];

/** The account a request is made for, as the caller's session knows it (SVC-03's login; SVC-07a's identity). */
export interface LobbyPlayer { accountId: number; name: string }

/**
 * What the service tells the bridge (SVC-07a), as it happens -- no polling: a seat freed (a leave, a logoff, a game's
 * end, a move to another game), and a game ended (its host gone, replaced by its host's next create, or ended by the
 * bridge). A game's end tells each seat it frees first, then the end.
 */
export type LobbyEvent =
  | { kind: 'unseated'; mediusWorldId: number; accountId: number }
  | { kind: 'ended'; mediusWorldId: number }
  /** SVC-07b: the game's host role handed on before the launch (`RoomService.hostGone`). */
  | { kind: 'host'; mediusWorldId: number; accountId: number };

/** One 0xed entry (`MediusChannelList_ExtraInfoResponse0`, 0x70 bytes), the fields `FUN_002e3b00` reads. */
export interface ChannelListEntry {
  status: number; mediusWorldId: number; playerCount: number; maxPlayers: number; securityLevel: number;
  genericField1: number; lobbyName: string; endOfList: boolean;
}

/** CreateChannel1's fields (`FUN_002ed740` D:L190247-190254). */
export interface CreateChannelRequest { applicationId: number; maxPlayers: number; lobbyName: string; lobbyPassword: string }
/** FindWorldByName's fields: the name +0x26, the type +0x68. */
export interface FindWorldRequest { name: string; worldType: number }
/** JoinChannel's fields: the world +0x28, the password +0x2c:32 (`FUN_002ee290`). */
export interface JoinChannelRequest { mediusWorldId: number; lobbyChannelPassword: string }
/** SetGameListFilter0's fields: +0x28, +0x2c, +0x30 (desktop@be557831 `MediusSetGameListFilterRequest0.cs`). */
export interface SetFilterRequest { filterField: number; comparisonOperator: number; baselineValue: number }
/** ClearGameListFilter0's FilterID +0x28. */
export interface ClearFilterRequest { filterId: number }

/** The replies: the status, and the world id (-1 on a failure, as Horizon's `MediusManager.cs:264`). */
export interface WorldReply { status: number; mediusWorldId: number; /** LINK-1: the share id, on a successful create only. Not a Medius field. */ lobbyId?: string }
export interface FilterReply { status: number; filterId: number }

/**
 * CreateGame1's fields as `FUN_002edda0` fills them (D:L190525-190578; `MediusCreateGameRequest1.cs`): ApplicationID
 * +0x28 (0x28e8), MinPlayers +0x2c (2), MaxPlayers +0x30 (PLAYERS, plus SPECTATORS when on), GameLevel +0x34 (0: the
 * map comes with the host's world report), GameName +0x38:64, GamePassword +0x78:32, SpectatorPassword +0x98:32,
 * PlayerSkillLevel +0xb8 (0), RulesSet +0xbc (0), GF1 +0xc0 (the room), GF2 +0xc4 (65000), GF3 +0xc8
 * (`FUN_002e99f0`, the clan value), GameHostType +0xcc (0).
 */
export interface CreateGameRequest {
  applicationId: number; minPlayers: number; maxPlayers: number; gameLevel: number; gameName: string; gamePassword: string;
  spectatorPassword: string; playerSkillLevel: number; rulesSet: number; genericField1: number; genericField2: number;
  genericField3: number; gameHostType: number;
  /**
   * DAY-5a (DAY.R5; **an adaptation**, product track -- not a Medius field, the original had no time-of-day variants):
   * the 0-based positions in the play list whose map is played as its `@s2u/archive` `MAP_VARIANTS` row, distinct ints
   * 0..31 (`isVariantPositions`). Absent or empty: a plain game. GameStats is untouched.
   */
  variants?: number[];
  /**
   * ROOM-BANS (`ROOM_BANS_ADAPTATION`; an intentional divergence, not a Medius field): the host's banned items and
   * lethal-grenade limit, exactly as `roomBans` reads them (`isRoomBans`; else Fail). Absent or none: no bans.
   */
  bans?: RoomBans;
}

/** JoinGame's fields (`FUN_002eda60` D:L190375-190395): the world +0x28, the join type +0x2c, the password +0x30:32. */
export interface JoinGameRequest { mediusWorldId: number; joinType: number; gamePassword: string }
/**
 * The 0x24 reply: the status, GameHostType +0x1c (Horizon's `MediusJoinGameResponse`; the client's reader does not take
 * it, `FUN_002edba0` reads from +0x20 on, D:L190440-190482) and the game's MediusWorldID -- not the connection info's
 * WorldID. The original carries two ids: the game's MediusWorldID (the create's answer, the JoinGame's +0x28) and the
 * connection info's WorldID (+0x54, the game server's world, which the connect dials), and the two differ in both
 * cross-revision logs -- cross1 MediusWorldID 2 and WorldID 1, cross2 3 and 2 (research 343 §2.2). `mediusWorldId` here
 * is the first, the game's; nothing of the connection info (+0x20 on: the DME's addresses, its WorldID, its keys) is
 * sent: a browser adaptation -- the page reaches the match room over the match server's own socket (SVC-07a). Under the
 * server split the door (`wss://<host>/g/<gameId>`) and the game token carry the one game id, this same `mediusWorldId`,
 * in place of the connection info's WorldID (SA.R22 (1)-(3); research 343 §4's table: one id where the original had two).
 */
export interface JoinGameReply { status: number; gameHostType: number; mediusWorldId: number; /** LINK-1: the share id, on a successful join only. */ lobbyId?: string }

/** One 0xeb entry (`MediusGameList_ExtraInfoResponse0`), the fields `FUN_002e1e10` copies (D:L183911-183970). */
export interface GameListEntry {
  status: number; mediusWorldId: number; playerCount: number; minPlayers: number; maxPlayers: number; gameLevel: number;
  playerSkillLevel: number; rulesSet: number; genericField1: number; genericField2: number; genericField3: number;
  securityLevel: number; worldStatus: number; gameHostType: number;   gameName: string;
  /** 256 bytes, hex. */
  gameStats: string;
  endOfList: boolean;
  /** LINK-1: the share id, on a listed game only. Absent on the NoResult row. Not stored on the game record. */
  lobbyId?: string;
  /**
   * BOTS-LAND (`CPU_SEAT_REPLACEABLE_ADAPTATION`): of `playerCount`, the CPU seats a joining player may take; sent only
   * when above 0 (absent with no CPUs and on the NoResult row). A product adaptation.
   */
  replaceable?: number;
  /**
   * CHT-3 (a browser adaptation): the game's host record is community. The briefing draws "unranked" and the
   * HyperNode label from this. Absent on a trusted host and on NoResult.
   */
  community?: true;
  /**
   * LOBBY-ROUND-SCORE (`GAME_LIST_LIVE_ADAPTATION`): a launched classic game's round now, from 1 (LCM-3's
   * `liveRounds().current`). Absent while staging, before the first round, in respawn, from a host that did not report
   * it, and on NoResult. Not a field of the original's list record.
   */
  round?: number;
  /**
   * GAME-DETAILS-POPUP (`GAME_LIST_MAPS_ADAPTATION`): the game's rotation, each position by its public name
   * (`mapVariantLabel`: a Day or Night position named so), in the play list's order. Absent with no map at all.
   */
  maps?: string[];
  /**
   * GAME-DETAILS-POPUP (`GAME_LIST_MAPS_ADAPTATION`): the rotation's cursor in `maps`, from 0 (`rotateMap`'s): a launched
   * game's position in play; for a game in its lobby, the position it plays when it launches. Absent with no `maps`.
   */
  mapAt?: number;
  /**
   * ROOM-BANS (`GAME_LIST_BANS_ADAPTATION`): a CUSTOM game's banned item ids and lethal-grenade limit, as its create sent
   * them (`GameRecord.bans`). Absent for a game with none and on NoResult. Not a field of the original's list record.
   */
  bans?: { items: number[]; grenades: number };
}

/**
 * LOBBY-ROUND-SCORE (a browser adaptation, product track; waits on the owner's ruling with HUD-ROUND-SCORE): the
 * briefing room's game list carries a launched game's round now, so GAME DETAILS can say how far it is before a player
 * joins -- the original's list record (Lobby 0xeb, research 162 s2) has no such field. An additive field of our own
 * `/lobby/game-list` wire, read from the host's report as the live cards read it (`liveRounds`' `current`).
 */
export const GAME_LIST_LIVE_ADAPTATION = 'a launched game\'s round now on its game list entry' as const;

/**
 * GAME-DETAILS-POPUP (a browser adaptation, product track; waits on the owner's ruling with LOBBY-ROUND-SCORE): the
 * briefing room's game list carries each game's rotation by its public names and the rotation's cursor, so the room's
 * details popup (SELECT held over a listed game) lists the maps and marks the one in play and the next -- or, for a game
 * in its lobby (not launched yet, or back between maps), the one it plays when it launches. The original's list record
 * has neither (research 162 s2). Additive fields of our own `/lobby/game-list` wire: the names as the live cards give
 * them (`liveNextMap`'s table, each position's variant by `gameVariantAt`), the position central's own cursor
 * (`rotateMap`, advanced only by the trusted host's completed-map reports). Between maps the cursor moves once the next
 * map's room is loaded (the host's report), as the entry's GameLevel does: until then it names the map just played.
 */
export const GAME_LIST_MAPS_ADAPTATION = 'a listed game\'s rotation by its public names and the rotation\'s cursor in it' as const;

/**
 * ROOM-BANS (a browser adaptation; with the rest of ROOM-BANS, ruled in by the controller's R2933, research 463): the briefing
 * room's game list carries a CUSTOM game's bans, so the room's details popup says CUSTOM and names what is banned before a
 * player joins. The original's list record has no such field (research 162 s2); an additive field of our own
 * `/lobby/game-list` wire, a copy of the game's own (`GameRecord.bans`, kept only when something is set).
 */
export const GAME_LIST_BANS_ADAPTATION = 'a listed CUSTOM game\'s banned items and grenade limit' as const;

/** What the host's world report changes (WorldReport0, the s4 slice's line 14; SVC-07a sends it). */
export interface GameReport {
  gameName?: string; minPlayers?: number; maxPlayers?: number; gameLevel?: number; playerSkillLevel?: number;
  rulesSet?: number; genericField1?: number; genericField2?: number; genericField3?: number; gameStats?: string;
  worldStatus?: number;
}

/** A game's seat: who, and as what. */
export interface GameMember { accountId: number; name: string; joinType: number }

/**
 * LCM-3 (the LIVE cards plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; product track, an adaptation): a
 * game's live report as its host last sent it (`ReportedGame`'s live fields, the directory's) or the in-process bridge
 * reads its room (`GameBridge.liveReport`) -- each field absent from an older host.
 */
export type LiveReport = Pick<ReportedGame, 'roster' | 'rounds' | 'respawnScore' | 'nextMap' | 'matchStartedAt'>;

/** LCM-3: one member of a live game as the live view gives it -- the type lives in `./lobbyData` (the public export keeps that module alone). */
export type { LiveMember } from './lobbyData';

/** A game's record (never the passwords in a reply). */
export interface GameRecord {
  /** Authoritative completed-map cursor; never a client WorldReport field. */
  rotation?: MapRotation;
  /** DAY-5a (an adaptation, product track): CREATE GAME's variant positions (`CreateGameRequest.variants`); absent for a plain game. */
  variants?: number[];
  /** ROOM-BANS (an adaptation): CREATE GAME's bans (`CreateGameRequest.bans`); absent for a game with none. */
  bans?: RoomBans;
  mediusWorldId: number; room: number | null; hostAccountId: number; applicationId: number; minPlayers: number;
  maxPlayers: number; gameLevel: number; playerSkillLevel: number; rulesSet: number; genericField1: number;
  genericField2: number; genericField3: number; securityLevel: number; worldStatus: number; gameHostType: number;
  gameName: string; gameStats: string;
}

/**
 * DAY-5a (DAY.R5; an adaptation, product track): whether `x` is a play list's variant positions -- an array of distinct
 * safe ints 0..31 (a play list's 32 slots, GameStats bytes 8..40). Read at the create and at the store's restore.
 */
export function isVariantPositions(x: unknown): x is number[] {
  return Array.isArray(x) && x.every((p) => Number.isSafeInteger(p) && p >= 0 && p <= 31) && new Set(x).size === x.length;
}

/**
 * DAY-5a's review F1 (DAY.R5, DAY.R7; an adaptation, product track): whether a map number's variant is offered -- a
 * `MAP_VARIANTS` row for it, accepted, or any row under the all-maps option. The one test, at the create's position 0
 * and at `offeredVariantPositions`.
 */
export function variantOffered(level: number, allMaps: boolean): boolean {
  return MAP_VARIANTS.some((v) => v.level === level && (v.accepted || (allMaps && v.variant !== 'xmas')));
}

/**
 * DAY-5a's review F1 (an adaptation, product track): a game's variant positions checked against its play list (`playlist
 * ?? [map]`, as the record and the bridge read it) once that list is known -- kept where the position is in the list and
 * its map's variant is offered (`variantOffered`); the rest `dropped`, for the caller's one log line. The one helper for
 * the placement record and the in-process bridge.
 */
export function offeredVariantPositions(positions: readonly number[], playlist: readonly string[], allMaps: boolean): { kept: number[]; dropped: number[] } {
  const kept: number[] = [], dropped: number[] = [];
  for (const p of positions) {
    const level = /^MP(\d+)$/i.exec(playlist[p] ?? '')?.[1];
    (p < playlist.length && level !== undefined && variantOffered(Number(level), allMaps) ? kept : dropped).push(p);
  }
  return { kept, dropped };
}

export interface RoomServiceOptions {
  /** OT.R71: whether a game's selected respawn (RulesSet bit 1) is played; on by default (`RESPAWN_RULES_ENABLED`), never a client field -- a test may pass false for the classic-only path. */
  respawnRules?: boolean;
  /**
   * The map stems the server offers (`MAPS`, `main.ts`'s allowlist). A game is bounded by FIRST_RELEASE_MAPS whatever
   * this says; the list only narrows it (empty: the eighteen). The `?mp` maps' rooms play the match server's served set,
   * narrowed by `MAPS` alone (MAPS-4, OT.R45), so the deploy sets `MAPS=MP1,MP2,MP5,MP6,MP7,MP8,MP11,MP12,MP51,MP52,MP53,MP64,MP71,MP72,MP81,MP83`
   * (DF-14, B5, RN-1, R41, OT.R193, R993, DT; the live line is the deploy's env, H430): the sixteen -- MP61 (SJ) and MP73
   * (SS) are offered once the owner has added each to central's line, his act (OT.R194): MP73 at the 29 December release's
   * deploy. Empty, both are offered wherever they are served.
   */
  maps: readonly string[];
  /**
   * NB-7's served rule (central's `main.ts` hands it on every start since LATER 66): the match server's played set
   * (`MatchServer.played`: the served set narrowed by `MAPS`), read at each check, which narrows FIRST_RELEASE_MAPS in
   * place of `maps` -- a game names one of the four the server plays. It never widens the four (OT.R58, the owner
   * 2026-10-16, reversing OT.R50's "the nightly offers every map its server plays" for CREATE GAME). Absent (a test's
   * lobby): FIRST_RELEASE_MAPS narrowed by `maps`.
   */
  offered?: () => readonly string[];
  /** BAM.R4: opt-in all-map test-server adaptation; still bounded by played maps. */
  allCreateGameMaps?: boolean;
  /**
   * The room set; the briefing rooms (`BRIEFING_ROOMS`, SA-17) by default, those `listed` names. Given, every room of it is
   * listed, numbered in its order from ROOM_WORLD_ID_FIRST_READING, and `listed` is not read.
   */
  rooms?: readonly RoomConfig[];
  /**
   * SA-54 ROOMS-LISTED (an adaptation): the briefing rooms listed, by name -- the rest hidden everywhere (not listed, not
   * joined by id, not found by name, no game created or restored in one). Each keeps its world id, ROOM_WORLD_ID_FIRST_READING
   * plus its place in the reading's order, whatever the set. Absent: `BRIEFING_ROOMS_LISTED_ADAPTATION` (US CENTRAL).
   * A name not of the eight throws (`main.ts` refuses the start before, `briefingRoomsSetting`).
   */
  listed?: readonly string[];
  /**
   * A game's live players from the match server (SVC-07a's bridge); null or absent: the service's own seats. BOTS-LAND
   * (OT.R81): a CPU's seat is a player's, so it is counted here (the list's count) like any seat.
   */
  livePlayers?: (mediusWorldId: number) => number | null;
  /**
   * LCM-3 (product track, an adaptation): a game's live report -- a placed game's host's last (`Directory.reportedGame`),
   * a local game's from the bridge's room (`GameBridge.liveReport`); null or absent: none, and the live readers answer null.
   */
  liveReport?: (mediusWorldId: number) => LiveReport | null;
  /** LCM-3: an account's medal 0-5 for the live view (`seatToldOf`: `ladder.ts` `medalOf` at its standing). Absent: 0. */
  liveMedal?: (accountId: number) => number;
  /** LCM-3: an account's clan tag for the live view (`clans.ts` `seatClanTagText`, the tag as UTF-8 text). Absent: "". */
  liveTag?: (accountId: number) => string;
  /**
   * BOTS-LAND (OT.R81; `CPU_SEAT_REPLACEABLE_ADAPTATION`): how many of a game's counted seats are CPUs a joining human
   * replaces -- the bridge's CPUs for a local game, the host's reported `bots` for a placed one. Absent: 0.
   */
  replaceableSeats?: (mediusWorldId: number) => number;
  /**
   * CHT-3: whether the game's host record is community (`directory.tierOf` of `placement.hostOf`). Absent: no
   * community flag on the list. A ranked place never asks a community host; the flag is for a game that is.
   */
  communityGame?: (mediusWorldId: number) => boolean;
  /** The bridge's ear (SVC-07a): each seat freed and each game ended, as it happens (`LobbyEvent`). */
  onEvent?: (event: LobbyEvent) => void;
  /**
   * The games the bridge keeps through their host's leave (SVC-07a, `LAUNCHED_GAME_OUTLIVES_HOST_PLACEHOLDER`): a
   * launched match room with seats in it. Absent: none (a launched game ends with its host; an unstarted one is handed
   * on, SVC-07b).
   */
  keepsGame?: (mediusWorldId: number) => boolean;
  /**
   * SVC-07b: whether an account's seat in a game is live -- its page seated in the game's match room (the bridge's).
   * The host's successor is a live seat when one is (`HOST_SUCCESSOR_READING`). Absent: every member counts as seated.
   */
  liveSeat?: (mediusWorldId: number, accountId: number) => boolean;
  /**
   * SVC-14: a player's rank tier, `FUN_002eae20`'s over the stored position (SVC-13's `LadderService.tier`), for the rank
   * gate (`RANK_GATE_ON_SERVER_ADAPTATION`). Absent: every player `RANK_TIER_UNRANKED_READING` -- no ladder, no answer.
   */
  rankTier?: (accountId: number) => number;
  /**
   * SA-6 (SA.R21 (c)): the next game id, from an allocator that outlives the process (`createServices` reserves blocks in
   * the store under the split, `ServiceStore.reserveGameIds`), so a host that outlives central never sees an id twice.
   * Absent -- without the split, today's path -- a counter in memory from 1, as before. Taken before the create changes
   * anything, so one that throws leaves the lobby as it was.
   */
  gameIds?: () => number;
  /**
   * LINK-1 (a product adaptation, OT.R53): the next share id, base64url and unguessable. Absent: 8 random bytes.
   * Kept in memory beside the game, never on `GameRecord` (a stored descriptor refuses an extra key).
   */
  lobbyIds?: () => string;
  /**
   * SA-6 (SA.R13): whether a game is placed on a host. A placed game's host role is handed on by its match server, never
   * here: `hostGone` keeps its ends (no player left, `keepsGame`) and leaves the hand-over to the host's `hostHandOver`,
   * which central mirrors (`mirrorHost`). Absent: no game is.
   */
  placed?: (mediusWorldId: number) => boolean;
  /**
   * SA-21: a game's descriptor changed (`descriptor`) -- a host's report accepted, its host handed on (`mirrorHost`), an
   * account banned -- for the caller to keep a placed game's on its split row. Absent: nothing told.
   */
  onDescriptor?: (mediusWorldId: number) => void;
}

/**
 * A launched game whose host leaves plays on while its match room has seats (SVC-07a): the match server carries the
 * match, as the original's DME session carries it to a new session master (`dlgGameLobby`'s `Session_master_migration`,
 * MP_MEDIUS_BECAME_LEADER), where Horizon ends a game with its host (`MediusManager.cs:256-257`). The game ends with
 * its room's last seat; its host's next create no longer ends it. Which console became the new master, and what the
 * list showed meanwhile, is not read. Before the launch the host's role is handed on instead (SVC-07b, `hostGone`).
 * [placeholder]
 */
export const LAUNCHED_GAME_OUTLIVES_HOST_PLACEHOLDER = 'plays on while seated' as const;

/**
 * BOTS-LAND (OT.R81, the merge controller's ruling 1 for area (b), 2026-10-24): an adaptation -- the port's, no original
 * (the original has no CPU players online). A CPU's seat is a player's: the game list counts it (1 human + 15 CPUs lists
 * 16 of 16), and JoinGame's full check (`joinGame`'s WorldIsFull at MaxPlayers) admits a newcomer to a free seat OR a
 * replaceable CPU seat (`RoomServiceOptions.replaceableSeats`): the bot chain's replacement of a CPU by a joining human
 * (FBA's priority, `match/src/roomBots.ts` `reconcile`, `prepareSwitch`) keeps a filled bot room joinable. A player's
 * join only: a watcher takes no CPU's seat, so it is bounded by every seat as before (dot's B138 review A 4). The
 * reply's fields are as before; the list's entry adds `replaceable` (the count, only when above 0) so the page's own
 * join checks ask the same (review A 1).
 */
export const CPU_SEAT_REPLACEABLE_ADAPTATION = 'a joining human replaces a CPU seat' as const;

/**
 * FF-1 (FF.R3, `docs/plans/2026-10-27-ff-respawn-247-lobby.md`; **an adaptation**, product track -- the original's
 * online had no server-hosted game): the system host account, the `hostAccountId` of every FF lobby game central makes
 * itself (`createSystemGame`). A reserved id, no stored row: no stored account has it (the store numbers accounts from
 * 1) nor any guest (negative ids, `guestId.ts`), so no login, ticket or session ever names it -- it has no password and
 * never logs in, is never a member of its game and never a seat in its match. Its games' host role is never handed on
 * (`hostGone`, `mirrorHost`, `confirmGame`), so a game made again from its descriptor after central's restart is read
 * back as an FF lobby by this host (`restoreGame`): the stored descriptor's shape stays as it was.
 */
export const FF_SYSTEM_HOST_ACCOUNT_ADAPTATION = 0;

/**
 * FF-1 (FF.R3-FF.R4; an adaptation): what `createSystemGame` takes -- CREATE GAME's fields with no password (an FF lobby
 * has none) and the GameStats a host's world report would carry, since no page reports it.
 */
export type SystemGameRequest = Omit<CreateGameRequest, 'gamePassword' | 'spectatorPassword'> & { gameStats: string };

/**
 * OPL (`docs/plans/2026-11-07-operator-lobby.md`; product track, an operator tool with no original): what
 * `createOperatorGame` takes -- a system game's fields (`SystemGameRequest`) and the game's password as the operator's
 * command kept it, its salted hash (`hashGamePassword`; null for none): the plaintext never reaches the file or central.
 */
export type OperatorGameRequest = SystemGameRequest & { gamePass: GamePassword | null };

/** The map stem a GameLevel names: the host reports atoi of the stem past "MP" (`FUN_002ef590` D:L191385-191390). */
export const levelStem = (level: number): string => `MP${level}`;

const S = LOBBY_STATUS;
const INT32 = (v: number): boolean => Number.isSafeInteger(v) && v >= -0x80000000 && v <= 0x7fffffff;
/** MinPlayers and MaxPlayers travel as 16-bit fields in the list (0xeb +0x22, +0x24: `FUN_002e1e10`). */
const U16 = (v: number): boolean => Number.isSafeInteger(v) && v >= 0 && v <= 0xffff;
/** A Medius string field: width - 1 bytes of UTF-8, no NUL; `empty` allows the empty text (a password). */
function fits(text: string, width: number, empty: boolean): boolean {
  if (text === '') return empty;
  return !text.includes('\0') && Buffer.byteLength(text, 'utf8') <= width - 1;
}
const isStats = (hex: string): boolean => /^(?:[0-9a-f]{2})*$/.test(hex) && hex.length <= GAME_STATS_HEX_LENGTH;
const padStats = (hex: string): string => hex.padEnd(GAME_STATS_HEX_LENGTH, '0');

/** The report's number fields, each copied to the record when present. */
const REPORT_INTS = ['minPlayers', 'maxPlayers', 'gameLevel', 'playerSkillLevel', 'rulesSet', 'genericField1', 'genericField2', 'genericField3', 'worldStatus'] as const;

interface Room { id: number; config: RoomConfig; members: Set<number> }
interface Game extends GameRecord {
  lobbyId: string; gamePass: GamePassword | null; spectatorPass: GamePassword | null; members: Map<number, GameMember>; banned: Set<number>;
  /** FF-1 (FF.R3): the keep-alive flag of an FF lobby game (`createSystemGame`); absent on every other game. Never on its record. */
  ffLobby?: true;
  /**
   * OPL (`docs/plans/2026-11-07-operator-lobby.md`; product track, an operator tool): an operator's lobby game
   * (`createOperatorGame`), kept as an FF lobby is (`kept`), never beside `ffLobby`. Never on its record.
   */
  opLobby?: true;
}

/**
 * SA-21: what a placed game's split row keeps of its lobby game -- its record, its passwords as salted hashes, its banned
 * accounts (in order) -- so a restarted central can make it again; its seats come from its host's hello (P3).
 * LATER 820 (an adaptation, product track): `lobbyId`, its share id (LINK-1), kept beside the record -- never on it -- so
 * the game's lobby link and its private LIVE key (`lobbyLinkHttp.ts` `LIVE_PRIVATE_KEY_ADAPTATION`) hold across the
 * restart; absent in a descriptor an older build wrote. The store's row only: no descriptor crosses the host link.
 */
export interface GameDescriptor { record: GameRecord; gamePass: GamePassword | null; spectatorPass: GamePassword | null; banned: number[]; lobbyId?: string }

/**
 * SA-21 (the review's F2): a game's record's fields and each one's kind -- every key `game()` returns, and no other -- so a
 * stored descriptor is read with exactly these (`serviceStore.ts` `isDescriptor`): a row carrying any other key (a
 * plaintext among them) is refused. The optional structured rotation cursor and DAY-5a's variant positions are validated separately; all other GameRecord fields are listed here.
 */
export const GAME_RECORD_FIELDS: Readonly<Record<Exclude<keyof GameRecord, 'rotation' | 'variants' | 'bans'>, 'int' | 'text' | 'room'>> = {
  mediusWorldId: 'int', room: 'room', hostAccountId: 'int', applicationId: 'int', minPlayers: 'int', maxPlayers: 'int', gameLevel: 'int',
  playerSkillLevel: 'int', rulesSet: 'int', genericField1: 'int', genericField2: 'int', genericField3: 'int', securityLevel: 'int',
  worldStatus: 'int', gameHostType: 'int', gameName: 'text', gameStats: 'text',
};
interface Session { room: number | null; game: number | null; filters: Map<number, SetFilterRequest>; name?: string }

/** A world neither closed nor inactive (`MediusManager.cs:257`'s test for a live game). */
const live = (g: GameRecord): boolean => g.worldStatus !== WORLD_STATUS.Closed && g.worldStatus !== WORLD_STATUS.Inactive;

/** Horizon pages a list: PageID from 1, PageSize (`MediusManager.cs:461-471`). */
function page<T>(items: readonly T[], pageId: number, pageSize: number): T[] {
  const from = Math.max(0, (pageId - 1) * pageSize);
  return items.slice(from, from + Math.max(0, pageSize));
}

export class RoomService {
  private readonly maps: readonly string[];
  private readonly respawnRules: boolean;
  /** NB-7's served rule: the server's played set (`RoomServiceOptions.offered`), narrowing the four (OT.R58); null: `maps`. */
  private readonly offered: (() => readonly string[]) | null;
  private readonly allCreateGameMaps: boolean;
  /** `localEventOff`: no server of this service can run the seasonal map. */
  private noEvent = false;
  private readonly livePlayers: (id: number) => number | null;
  /** LCM-3: the live view's sources (`RoomServiceOptions.liveReport`, `liveMedal`, `liveTag`). */
  private readonly liveReport: (id: number) => LiveReport | null;
  private readonly liveMedal: (accountId: number) => number;
  private readonly liveTag: (accountId: number) => string;
  /** BOTS-LAND: a game's replaceable CPU seats (`CPU_SEAT_REPLACEABLE_ADAPTATION`). */
  private readonly replaceableSeats: (id: number) => number;
  private readonly communityGame: (id: number) => boolean;
  private readonly onEvent: (event: LobbyEvent) => void;
  private readonly keepsGame: (id: number) => boolean;
  private readonly liveSeat: (id: number, accountId: number) => boolean;
  private readonly rankTier: (accountId: number) => number;
  private readonly rooms: Room[];
  private readonly games = new Map<number, Game>();
  private readonly sessions = new Map<number, Session>();
  private nextGameId = 1;
  private readonly gameIds: () => number;
  /** LINK-1: share id by world, and world by share id. Retired in `endGame`. Not part of the stored record. */
  private readonly lobbyOfWorld = new Map<number, string>();
  private readonly worldOfLobby = new Map<string, number>();
  private readonly lobbyIds: () => string;
  private readonly placed: (id: number) => boolean;
  /** HS-234: told as a game ends, its record still here (`stats/matchRecords.ts` `lastingGameFacts`); null, nobody asks. */
  onGameEnding: ((mediusWorldId: number) => void) | null = null;
  /** SA-21: a game's descriptor changed (`RoomServiceOptions.onDescriptor`). */
  private readonly onDescriptor: (id: number) => void;
  /**
   * SA-21 (P2, P3): the games made again at central's open (`restoreGame`) and not yet confirmed by their host's hello
   * (`confirmGame`): unlisted, not found by name, not joinable, no report taken, never handed on or ended by a host's
   * leave -- the placement ends one its host does not confirm.
   */
  private readonly unconfirmed = new Set<number>();
  /** HS-033: each game's accounts that showed its own password at a join (`mayPlay`); memory only, never stored or told. */
  private readonly shown = new WeakMap<Game, Set<number>>();
  /** FF-1 (FF.R5): the FF lobbies' names held from players' creates (`reserveGameNames`); none by default. */
  private reservedNames: () => readonly string[] = () => [];
  /** OPL: the operator's lobbies' names held from players' creates (`reserveOperatorNames`); none by default. */
  private operatorNames: () => readonly string[] = () => [];

  /**
   * The seasonal map's files are not beside a central that makes every room itself (`localEvent.ts`; a service adaptation,
   * product track): a game naming it is refused as a map not offered (`MAP_NOT_OFFERED_STATUS_PLACEHOLDER`, "Create Game
   * Failed!"), at its create or its world report, never made to fail on its load. Under the split it is the placement's
   * (`Placement.localEventOff`): a host may have the map.
   */
  localEventOff(): void { this.noEvent = true; }

  constructor(options: RoomServiceOptions) {
    this.maps = options.maps.map((m) => m.toUpperCase());
    this.respawnRules = options.respawnRules ?? RESPAWN_RULES_ENABLED;
    this.offered = options.offered ?? null;
    this.allCreateGameMaps = options.allCreateGameMaps === true;
    this.livePlayers = options.livePlayers ?? (() => null);
    this.liveReport = options.liveReport ?? (() => null);
    this.liveMedal = options.liveMedal ?? (() => 0);
    this.liveTag = options.liveTag ?? (() => '');
    this.replaceableSeats = options.replaceableSeats ?? (() => 0);
    this.communityGame = options.communityGame ?? (() => false);
    this.onEvent = options.onEvent ?? (() => undefined);
    this.keepsGame = options.keepsGame ?? (() => false);
    this.liveSeat = options.liveSeat ?? (() => true);
    this.rankTier = options.rankTier ?? (() => RANK_TIER_UNRANKED_READING);
    this.gameIds = options.gameIds ?? (() => this.nextGameId++);
    this.lobbyIds = options.lobbyIds ?? (() => randomBytes(8).toString('base64url'));
    this.placed = options.placed ?? (() => false);
    this.onDescriptor = options.onDescriptor ?? (() => undefined);
    // SA-54 ROOMS-LISTED: the briefing rooms listed, each its reading-order id (so an id never shifts as the set changes);
    // OT.R78: each drawn with its display name, its region the reading's
    this.rooms = options.rooms
      ? options.rooms.map((config, i) => ({ id: ROOM_WORLD_ID_FIRST_READING + i, config: { ...config }, members: new Set() }))
      : listedBriefingRooms(options.listed ?? BRIEFING_ROOMS_LISTED_ADAPTATION).map(({ place, room }) => ({ id: ROOM_WORLD_ID_FIRST_READING + place, config: { ...room, name: briefingRoomDisplayName(room.name) }, members: new Set() }));
  }

  // ---- the nine pairs ----

  /** ChannelList_ExtraInfo0: a 0xed entry per room of the page; none, one NoResult entry ending the list (`MLS.cs:3386-3395`). */
  channelList(pageId: number, pageSize: number): ChannelListEntry[] {
    const rooms = page(this.rooms, pageId, pageSize);
    if (rooms.length === 0) {
      return [{ status: S.NoResult, mediusWorldId: 0, playerCount: 0, maxPlayers: 0, securityLevel: 0, genericField1: 0, lobbyName: '', endOfList: true }];
    }
    return rooms.map((r, i) => ({
      // SA-17: # of PLAYERS, the room's members (ROOM_PLAYER_COUNT_PLACEHOLDER: a player in one of its games among them)
      status: S.Success, mediusWorldId: r.id, playerCount: ROOM_PLAYER_COUNT_PLACEHOLDER === 'members' ? r.members.size : 0, maxPlayers: r.config.maxPlayers,
      securityLevel: r.config.password === '' ? SECURITY_LEVEL.None : SECURITY_LEVEL.PlayerPassword,
      genericField1: r.config.genericField1, lobbyName: r.config.name, endOfList: i === rooms.length - 1,
    }));
  }

  /** CreateChannel1: a room of the name exists, ChannelNameExists with its id (`MLS.cs:3106-3115`); else none is made. */
  createChannel(_player: LobbyPlayer, req: CreateChannelRequest): WorldReply {
    const room = this.rooms.find((r) => r.config.name === req.lobbyName);
    return room ? { status: S.ChannelNameExists, mediusWorldId: room.id } : { status: NEW_ROOM_STATUS_PLACEHOLDER, mediusWorldId: -1 };
  }

  /** FindWorldByName: the room (type 1) or the live game (type 0) of the name. */
  findWorldByName(_player: LobbyPlayer, req: FindWorldRequest): WorldReply {
    if (req.worldType === FIND_WORLD_TYPE.Lobby) {
      const room = this.rooms.find((r) => r.config.name === req.name);
      return room ? { status: S.Success, mediusWorldId: room.id } : { status: FIND_WORLD_NOT_FOUND_READING.lobby, mediusWorldId: -1 };
    }
    // A closed or inactive world is no game to find (SVC-06's review): the live one of the name, else none. SA-21: nor one
    // awaiting its host's hello.
    const game = [...this.games.values()].find((g) => g.gameName === req.name && live(g) && !this.unconfirmed.has(g.mediusWorldId));
    return game ? { status: S.Success, mediusWorldId: game.mediusWorldId } : { status: FIND_WORLD_NOT_FOUND_READING.game, mediusWorldId: -1 };
  }

  /**
   * JoinChannel: into the room (out of any other); refused, in this order: not found, a tier the room's rank bits do not
   * admit (SVC-14: `CanJoinRoom`'s rule, `rankAdmitsRoom`, RANK_REFUSED_STATUS_PLACEHOLDER -- the console asks it
   * before it sends anything), the password, full.
   */
  joinChannel(player: LobbyPlayer, req: JoinChannelRequest): WorldReply {
    const room = this.rooms.find((r) => r.id === req.mediusWorldId);
    if (!room) return { status: S.ChannelNotFound, mediusWorldId: -1 };
    if (!rankAdmitsRoom(room.config.genericField1, this.rankTier(player.accountId))) return { status: RANK_REFUSED_STATUS_PLACEHOLDER, mediusWorldId: -1 };
    if (room.config.password !== '' && req.lobbyChannelPassword !== room.config.password) return { status: S.InvalidPassword, mediusWorldId: -1 };
    if (!room.members.has(player.accountId) && room.members.size >= room.config.maxPlayers) return { status: ROOM_FULL_STATUS_READING, mediusWorldId: -1 };
    this.leaveRoom(player.accountId);
    room.members.add(player.accountId);
    const joined = this.sessionOf(player);
    joined.room = room.id;
    return { status: S.Success, mediusWorldId: room.id };
  }

  /** SetGameListFilter0: one filter per field (FILTER_ID_READING); a field no game record answers is refused. */
  setGameListFilter(player: LobbyPlayer, req: SetFilterRequest): FilterReply {
    const known = (Object.values(FILTER_FIELD) as number[]).includes(req.filterField);
    if (!known || !(Object.values(COMPARISON) as number[]).includes(req.comparisonOperator) || !INT32(req.baselineValue)) {
      return { status: S.Fail, filterId: 0 };
    }
    this.sessionOf(player).filters.set(req.filterField, { ...req });
    return { status: S.Success, filterId: req.filterField };
  }

  /** ClearGameListFilter0: the filter of that id goes; success whether or not it was set (`MLS.cs:2759-2766`). */
  clearGameListFilter(player: LobbyPlayer, req: ClearFilterRequest): { status: number } {
    this.sessionOf(player).filters.delete(req.filterId);
    return { status: S.Success };
  }

  /** GameList_ExtraInfo0: the staging and active games every filter keeps, by id; none, one NoResult entry (`MLS.cs:2526-2533`). */
  gameList(player: LobbyPlayer, pageId: number, pageSize: number): GameListEntry[] {
    const session = this.sessionOf(player);
    const listed = [...this.games.values()]
      .filter((g) => g.worldStatus === WORLD_STATUS.Staging || g.worldStatus === WORLD_STATUS.Active)
      .filter((g) => [...session.filters.values()].every((f) => this.passes(g, f, session)))
      .sort((a, b) => a.mediusWorldId - b.mediusWorldId);
    const games = page(listed, pageId, pageSize);
    if (games.length === 0) {
      return [{
        status: S.NoResult, mediusWorldId: 0, playerCount: 0, minPlayers: 0, maxPlayers: 0, gameLevel: 0, playerSkillLevel: 0,
        rulesSet: 0, genericField1: 0, genericField2: 0, genericField3: 0, securityLevel: 0, worldStatus: 0, gameHostType: 0,
        gameName: '', gameStats: padStats(''), endOfList: true,
      }];
    }
    return games.map((g, i) => ({
      status: S.Success, mediusWorldId: g.mediusWorldId, playerCount: this.playerCount(g), minPlayers: g.minPlayers,
      maxPlayers: g.maxPlayers, gameLevel: g.gameLevel, playerSkillLevel: g.playerSkillLevel, rulesSet: g.rulesSet,
      genericField1: g.genericField1, genericField2: g.genericField2, genericField3: g.genericField3,
      securityLevel: g.securityLevel, worldStatus: g.worldStatus, gameHostType: g.gameHostType, gameName: g.gameName,
      gameStats: g.gameStats, endOfList: i === games.length - 1, lobbyId: g.lobbyId,
      ...(this.replaceableSeats(g.mediusWorldId) > 0 ? { replaceable: this.replaceableSeats(g.mediusWorldId) } : {}),
      ...(this.communityGame(g.mediusWorldId) ? { community: true as const } : {}),
      ...this.listedLive(g),
      ...this.listedMaps(g),
      ...(g.bans ? { bans: { items: [...g.bans.items], grenades: g.bans.grenades } } : {}),   // ROOM-BANS (GAME_LIST_BANS_ADAPTATION): a copy
    }));
  }

  /** GAME-DETAILS-POPUP (`GAME_LIST_MAPS_ADAPTATION`): a game's rotation by its public names, and the rotation's cursor in it. */
  private listedMaps(g: Game): { maps?: string[]; mapAt?: number; variants?: number[] } {
    const playlist = explicitPlaylist(gameStatsD(g.gameStats), `MP${g.gameLevel}`);
    if (playlist.some((stem) => !(Number(stem.slice(2)) >= 1))) return {};   // no map at all: a game with neither a list nor a level
    const maps = playlist.map((stem, i) => mapVariantLabel(stem, this.gameVariantAt(g.mediusWorldId, i)));
    const variants = this.variantPositions(g.mediusWorldId, playlist)?.kept;
    return { maps, mapAt: g.rotation?.index ?? 0, ...(variants?.length ? { variants } : {}) };   // in play once launched; in its lobby, the map it plays next
  }

  /** LOBBY-ROUND-SCORE (`GAME_LIST_LIVE_ADAPTATION`): a launched game's round now for its list entry. */
  private listedLive(g: Game): { round?: number } {
    if (g.worldStatus !== WORLD_STATUS.Active) return {};
    const round = this.liveRounds(g.lobbyId)?.current ?? 0;
    return round >= 1 ? { round } : {};
  }

  /**
   * CreateGame1: a game in the session's room, pending until its host's world report (`Game.cs:96`). The client sends
   * it from a room only, GF1 the room's id it kept (`DAT_0066a538`, set by CreateChannel1's or FindWorldByName's reply,
   * D:L190310, D:L190345; sent at D:L190576). LATER 1047 (`SESSION_ROOM_RESTORED_AT_CREATE_ADAPTATION`): a session with
   * no room -- central restarted under the page -- is first joined to the room GF1 names, through `joinChannel` with no
   * room password, and refused Fail when that join is. Refused: no room or another room's id, a field that does not fit (Fail,
   * as Horizon's name filter), a map not offered (OT.R16), a name a live game holds (GameNameExists), a full room
   * (GAMES_PER_ROOM_PLACEHOLDER). Past every check, the account's game before is left (GAMES_PER_HOST_PLACEHOLDER):
   * handed on to its next player, or ended with none (`hostGone`, SVC-07b).
   */
  createGame(player: LobbyPlayer, req: CreateGameRequest): WorldReply {
    const refused = (status: number): WorldReply => ({ status, mediusWorldId: -1 });
    const session = this.sessionOf(player);
    // LATER 1047 (SESSION_ROOM_RESTORED_AT_CREATE_ADAPTATION): a roomless session re-enters the room it names by joinChannel's gates
    if (session.room === null && this.joinChannel(player, { mediusWorldId: req.genericField1, lobbyChannelPassword: '' }).status !== S.Success) {
      return refused(S.Fail);
    }
    const room = session.room;
    if (room === null || req.genericField1 !== room) return refused(S.Fail);
    const ints = [req.applicationId, req.gameLevel, req.playerSkillLevel, req.rulesSet, req.genericField1, req.genericField2, req.genericField3, req.gameHostType];
    if (!ints.every(INT32) || !U16(req.minPlayers) || !U16(req.maxPlayers) || req.maxPlayers < 1
      || !fits(req.gameName, LOBBY_WIDTHS.gameName, false) || !fits(req.gamePassword, LOBBY_WIDTHS.gamePassword, true)
      || !fits(req.spectatorPassword, LOBBY_WIDTHS.gamePassword, true)) return refused(S.Fail);
    if (!this.respawnRules && (req.rulesSet & RULES_SET.AllowRespawn) !== 0) return refused(RESPAWN_REFUSED_STATUS_PLACEHOLDER);
    if (!this.offersLevel(req.gameLevel)) return refused(MAP_NOT_OFFERED_STATUS_PLACEHOLDER);
    // DAY-5a (DAY.R5, DAY.R7; an adaptation): malformed positions Fail; position 0 judged against the create's own map
    // (GameLevel 0 leaves it to the play list); a variant is offered once accepted, or under the all-maps option
    const variants = req.variants ?? [];
    if (!isVariantPositions(variants)) return refused(S.Fail);
    if (variants.length > 0) {
      if (!MAP_VARIANTS.some((v) => v.accepted || this.allCreateGameMaps)
        || (req.gameLevel !== 0 && variants.includes(0) && !variantOffered(req.gameLevel, this.allCreateGameMaps))
        || (this.noEvent && variants.includes(0) && levelStem(req.gameLevel) === CROSSROADS_XMAS.stem)) return refused(MAP_NOT_OFFERED_STATUS_PLACEHOLDER);
    }
    if (req.bans !== undefined && !isRoomBans(req.bans)) return refused(S.Fail);   // ROOM-BANS: as read, or Fail
    if (req.bans !== undefined && !bansLeaveEverySlot(req.bans.items, req.bans.grenades)) return refused(S.Fail);   // ROOM-BANS, NO-NONE: every side keeps a primary and equipment for every slot
    const bans = req.bans !== undefined && hasBans(req.bans) ? { items: [...req.bans.items], grenades: req.bans.grenades } : null;
    const hosted = this.gamesHostedBy(player.accountId).filter((id) => !this.keepsGame(id));
    const replaced = hosted.slice(0, Math.max(0, hosted.length - GAMES_PER_HOST_PLACEHOLDER + 1));
    // The games replaced end only with no player to hand them to (SVC-07b, `hostGone`); one handed on keeps its name and
    // its place in the room.
    const ending = new Set(replaced.filter((id) => this.successorOf(this.games.get(id)!) === null));
    if (this.nameTaken(req.gameName, ending) || this.nameReserved(req.gameName)) return refused(S.GameNameExists);   // FF-1 (FF.R5)
    if ([...this.games.values()].filter((g) => g.room === room && !ending.has(g.mediusWorldId)).length >= GAMES_PER_ROOM_PLACEHOLDER) {
      return refused(S.NumGameWorldsPerLobbyWorldExceeded);
    }
    // SA-6 (the review's F1): the id is had before anything changes -- an allocator that cannot give one (the store's, under
    // the split) refuses the create with the creator's game before untouched, never handed on or ended for nothing.
    const id = this.gameIds();
    const lobbyId = this.takeLobbyId();
    for (const old of replaced) this.hostGone(old);
    this.games.set(id, {
      lobbyId,
      mediusWorldId: id, room, hostAccountId: player.accountId, applicationId: req.applicationId, minPlayers: req.minPlayers,
      maxPlayers: req.maxPlayers, gameLevel: req.gameLevel, playerSkillLevel: req.playerSkillLevel, rulesSet: req.rulesSet,
      genericField1: req.genericField1, genericField2: req.genericField2, genericField3: req.genericField3,
      // SPECTATOR_PASSWORD_SECURITY_BIT_READING (WATCH-JOIN W1): bit 4 for a spectator password beside bit 1 for a game
      // password; a world report never changes it (SecurityLevel is not among the reported fields).
      securityLevel: (req.gamePassword === '' ? SECURITY_LEVEL.None : SECURITY_LEVEL.PlayerPassword)
        | (req.spectatorPassword === '' ? SECURITY_LEVEL.None : SECURITY_LEVEL.SpectatorPassword),
      worldStatus: WORLD_STATUS.PendingCreation, gameHostType: req.gameHostType, gameName: req.gameName, gameStats: padStats(''),
      // SA-21 (the seat's ruling 1): the passwords kept as salted hashes only, here as in the store
      gamePass: hashGamePassword(req.gamePassword), spectatorPass: hashGamePassword(req.spectatorPassword), members: new Map(), banned: new Set(),
      ...(variants.length > 0 ? { variants: [...variants] } : {}),   // DAY-5a: kept on the game; none for a plain game
      ...(bans ? { bans } : {}),                                     // ROOM-BANS: kept on the game; none, no key
    });
    this.bindLobby(id, lobbyId);
    return { status: S.Success, mediusWorldId: id, lobbyId };
  }

  /**
   * FF-1 (FF.R3, FF.R4; **an adaptation**, product track -- the original's games were all a player's): an FF lobby game
   * central makes itself, beside `createGame` -- hosted by the system account (`FF_SYSTEM_HOST_ACCOUNT_ADAPTATION`), no
   * member, no password, flagged `ffLobby` (kept through its last human's leave, an unseen seat's unseat and its host's
   * hello after a restart), its fields and GameStats the caller's (`ffLobby.ts`: no page reports it). Pending until it is
   * placed, as a player's game is until its report. Refused as a create is: a room not listed (Fail), a field that does
   * not fit (Fail), respawn not played, a map not offered, a name a live game holds (GameNameExists), a full room.
   */
  createSystemGame(req: SystemGameRequest): WorldReply {
    const refused = (status: number): WorldReply => ({ status, mediusWorldId: -1 });
    const room = req.genericField1;
    if (!this.rooms.some((r) => r.id === room)) return refused(S.Fail);
    const ints = [req.applicationId, req.gameLevel, req.playerSkillLevel, req.rulesSet, req.genericField1, req.genericField2, req.genericField3, req.gameHostType];
    if (!ints.every(INT32) || !U16(req.minPlayers) || !U16(req.maxPlayers) || req.maxPlayers < 1
      || !fits(req.gameName, LOBBY_WIDTHS.gameName, false) || !isStats(req.gameStats)) return refused(S.Fail);
    if (!this.respawnRules && (req.rulesSet & RULES_SET.AllowRespawn) !== 0) return refused(RESPAWN_REFUSED_STATUS_PLACEHOLDER);
    const stats = padStats(req.gameStats);
    // Only the stock CPU maps can seed a 24/7 game. Human-created rooms use createGame.
    if (req.variants?.length) return refused(S.Fail);
    if (!this.offersLevel(mapLevel(req.gameLevel, stats))) return refused(MAP_NOT_OFFERED_STATUS_PLACEHOLDER);
    if (this.nameTaken(req.gameName, new Set())) return refused(S.GameNameExists);
    if ([...this.games.values()].filter((g) => g.room === room).length >= GAMES_PER_ROOM_PLACEHOLDER) return refused(S.NumGameWorldsPerLobbyWorldExceeded);
    const id = this.gameIds();
    const lobbyId = this.takeLobbyId();
    this.games.set(id, {
      lobbyId,
      mediusWorldId: id, room, hostAccountId: FF_SYSTEM_HOST_ACCOUNT_ADAPTATION, applicationId: req.applicationId, minPlayers: req.minPlayers,
      maxPlayers: req.maxPlayers, gameLevel: req.gameLevel, playerSkillLevel: req.playerSkillLevel, rulesSet: req.rulesSet,
      genericField1: req.genericField1, genericField2: req.genericField2, genericField3: req.genericField3,
      securityLevel: SECURITY_LEVEL.None, worldStatus: WORLD_STATUS.PendingCreation, gameHostType: req.gameHostType,
      gameName: req.gameName, gameStats: stats, gamePass: null, spectatorPass: null, members: new Map(), banned: new Set(), ffLobby: true,
    });
    this.bindLobby(id, lobbyId);
    return { status: S.Success, mediusWorldId: id, lobbyId };
  }

  /**
   * OPL (`docs/plans/2026-11-07-operator-lobby.md`; **an adaptation**, product track -- an operator tool, the original had
   * no server-owned game): the operator's lobby (`opLobby.ts`, `op open`), made as `createSystemGame` makes an FF lobby --
   * the system host, no member, its GameStats the caller's, pending until placed -- with two differences. Its map is any
   * map stem (`MP1`..`MP99`): **the map offer (`offersLevel`) is not asked here, and only here** -- the operator's one
   * game is the override's whole scope, and every other path (a player's create, a world report, the FF seeder's create,
   * a rotation) still refuses a map outside it. Whether the named host plays the map is the placement's question (the
   * host's served stems, `Placement.opHostRefusal`). And it may carry a password (`gamePass`, kept as its hash). Refused
   * as `createSystemGame` refuses: a room not listed, a field that does not fit, respawn not played, a name a live game
   * holds or an FF lobby's name, a full room.
   */
  createOperatorGame(req: OperatorGameRequest): WorldReply {
    const refused = (status: number): WorldReply => ({ status, mediusWorldId: -1 });
    const room = req.genericField1;
    if (!this.rooms.some((r) => r.id === room)) return refused(S.Fail);
    const ints = [req.applicationId, req.gameLevel, req.playerSkillLevel, req.rulesSet, req.genericField1, req.genericField2, req.genericField3, req.gameHostType];
    if (!ints.every(INT32) || !U16(req.minPlayers) || !U16(req.maxPlayers) || req.maxPlayers < 1
      || !fits(req.gameName, LOBBY_WIDTHS.gameName, false) || !isStats(req.gameStats)) return refused(S.Fail);
    if (req.gameLevel < 1 || req.gameLevel > 99) return refused(S.Fail);   // a stem MP1..MP99
    if (!this.respawnRules && (req.rulesSet & RULES_SET.AllowRespawn) !== 0) return refused(RESPAWN_REFUSED_STATUS_PLACEHOLDER);
    if (this.nameTaken(req.gameName, new Set()) || this.reservedNames().some((n) => n === drawnName(req.gameName))) return refused(S.GameNameExists);
    if ([...this.games.values()].filter((g) => g.room === room).length >= GAMES_PER_ROOM_PLACEHOLDER) return refused(S.NumGameWorldsPerLobbyWorldExceeded);
    const id = this.gameIds();
    const lobbyId = this.takeLobbyId();
    this.games.set(id, {
      lobbyId,
      mediusWorldId: id, room, hostAccountId: FF_SYSTEM_HOST_ACCOUNT_ADAPTATION, applicationId: req.applicationId, minPlayers: req.minPlayers,
      maxPlayers: req.maxPlayers, gameLevel: req.gameLevel, playerSkillLevel: req.playerSkillLevel, rulesSet: req.rulesSet,
      genericField1: req.genericField1, genericField2: req.genericField2, genericField3: req.genericField3,
      securityLevel: req.gamePass === null ? SECURITY_LEVEL.None : SECURITY_LEVEL.PlayerPassword,
      worldStatus: WORLD_STATUS.PendingCreation, gameHostType: req.gameHostType, gameName: req.gameName, gameStats: padStats(req.gameStats),
      gamePass: req.gamePass ? { salt: req.gamePass.salt, hash: req.gamePass.hash } : null, spectatorPass: null,
      members: new Map(), banned: new Set(), opLobby: true,
    });
    this.bindLobby(id, lobbyId);
    return { status: S.Success, mediusWorldId: id, lobbyId };
  }

  /**
   * DAY-5a's review F1 (an adaptation): the game's variant positions filtered against `playlist` (its play list once the
   * world report's GameStats names it, else `[map]`) and this service's offer (`offeredVariantPositions`); null for a game
   * with none or no game. The game's own positions are left as created: the callers carry the kept ones.
   */
  variantPositions(mediusWorldId: number, playlist: readonly string[]): { kept: number[]; dropped: number[] } | null {
    const v = this.games.get(mediusWorldId)?.variants;
    return v && v.length > 0 ? offeredVariantPositions(v, playlist, this.allCreateGameMaps) : null;
  }

  /**
   * LATER 1799 (b) (an adaptation: the original has no Day maps): the variant a game plays at its play list's position
   * `index` -- the play list's stem at `index` when that position is among the game's kept variant positions
   * (`variantPositions`) and `MAP_VARIANTS` holds the pair, as `lobbyLinkHttp`'s `liveVariantOf` reads the live card's;
   * null for a plain position, an index off the list, or no game.
   */
  gameVariantAt(mediusWorldId: number, index: number): MapVariant | null {
    const record = this.game(mediusWorldId);
    if (!record) return null;
    const playlist = explicitPlaylist(gameStatsD(record.gameStats), `MP${record.gameLevel}`);
    if (!this.variantPositions(mediusWorldId, playlist)?.kept.includes(index)) return null;
    const stem = playlist[index]?.toUpperCase();
    return MAP_VARIANTS.find((v) => v.stem === stem)?.variant ?? null;
  }

  /** LATER 1799 (b): the variant a game plays now (`gameVariantAt` at its rotation index); null for a plain game or none. */
  gameVariant(mediusWorldId: number): MapVariant | null {
    return this.gameVariantAt(mediusWorldId, this.game(mediusWorldId)?.rotation?.index ?? 0);
  }

  /** OPL: whether a game is an operator's lobby (`createOperatorGame`, or adopted again after central's restart). */
  isOpLobby(mediusWorldId: number): boolean {
    return this.games.get(mediusWorldId)?.opLobby === true;
  }

  /** OPL: the operator's lobby games here now, by id. */
  opLobbies(): number[] {
    return [...this.games.values()].filter((g) => g.opLobby === true).map((g) => g.mediusWorldId).sort((a, b) => a - b);
  }

  /**
   * OPL: a system-hosted game made again from its descriptor at central's open (`restoreGame` reads every one as an FF
   * lobby: the descriptor's shape is unchanged) taken back as the operator's lobby it was -- `opLobby.ts` asks it for the
   * games of an operator's lobby's name. Answers whether the game is one now. Never a player's game.
   */
  adoptOpLobby(mediusWorldId: number): boolean {
    const game = this.games.get(mediusWorldId);
    if (!game || game.hostAccountId !== FF_SYSTEM_HOST_ACCOUNT_ADAPTATION) return false;
    delete game.ffLobby;
    game.opLobby = true;
    return true;
  }

  /** OPL: the operator's lobbies' names held from players, as `reserveGameNames` holds the FF lobbies'. */
  reserveOperatorNames(names: () => readonly string[]): void {
    this.operatorNames = names;
  }

  /** FF-1 (FF.R3): whether a game is an FF lobby (`createSystemGame`, or made again from one's descriptor). */
  isFfLobby(mediusWorldId: number): boolean {
    return this.games.get(mediusWorldId)?.ffLobby === true;
  }

  /** FF-1 (FF.R4): the FF lobby games here now -- placed, being placed, or made again at the open and unconfirmed -- by id. */
  ffLobbies(): number[] {
    return [...this.games.values()].filter((g) => g.ffLobby === true).map((g) => g.mediusWorldId).sort((a, b) => a - b);
  }

  /**
   * FF-1 (FF.R5): the FF lobbies' names held from players -- a create, or a world report's rename, whose name as the list
   * draws it (`drawnName`) is one of them answers GameNameExists, whether or not that FF lobby is up (`ffLobby.ts`).
   */
  reserveGameNames(names: () => readonly string[]): void {
    this.reservedNames = names;
  }

  /**
   * JoinGame: a seat in the game (out of any other). Refused, in this order: not found -- or pending, to anyone but its
   * host, as it is not listed yet (GameNotFound) -- a player's tier its GameStats byte 7 does not admit, its host aside
   * (SVC-14: `GameRejectsRank`'s rule, `rankAdmitsGame`, RANK_REFUSED_STATUS_PLACEHOLDER; a player's join only, as
   * `aux_join_game` asks it -- `JoinAsSpectator == 0 AND GameRejectsRank`, research 314's P:L4571, WATCH-JOIN W8; it read
   * "for a player and a watcher alike" before) -- banned (PlayerBanned), the password the join type is checked against
   * (InvalidPassword; SPECTATOR_PASSWORD_READING), full (WorldIsFull): every seat taken (MaxPlayers, the players and the
   * spectator slots together), or a player past the row's IN MAX (`playerSeats`). A watcher is bounded by the sum only:
   * past the spectator slots it is the host's to refuse (WATCH_SLOTS_HOST_REFUSAL_READING, the room's
   * `TOO_MANY_SPECTATORS`); until WATCH-JOIN W2 it was refused here past GameStats byte 4 (research 154 §6's departure).
   */
  joinGame(player: LobbyPlayer, req: JoinGameRequest): JoinGameReply {
    const game = this.games.get(req.mediusWorldId);
    const refused = (status: number): JoinGameReply => ({ status, gameHostType: game?.gameHostType ?? 0, mediusWorldId: -1 });
    if (!game || game.worldStatus === WORLD_STATUS.Closed || this.unconfirmed.has(game.mediusWorldId)   // SA-21: not yet confirmed
      || (game.worldStatus === WORLD_STATUS.PendingCreation && game.hostAccountId !== player.accountId)) return refused(S.GameNotFound);
    const watching = req.joinType === JOIN_TYPE.Spectator;
    if (!watching && game.hostAccountId !== player.accountId
      && !rankAdmitsGame(gameStatsD(game.gameStats)[7]!, this.rankTier(player.accountId))) return refused(RANK_REFUSED_STATUS_PLACEHOLDER);
    if (game.banned.has(player.accountId)) return refused(S.PlayerBanned);
    const pass = watching && SPECTATOR_PASSWORD_READING === 'spectator-else-game' && game.spectatorPass !== null
      ? game.spectatorPass : game.gamePass;
    // SA-21: the join's password compared with the kept hash (one path for every game); the answers as before
    if (pass !== null && !gamePasswordMatches(pass, req.gamePassword)) return refused(S.InvalidPassword);
    const seat = game.members.get(player.accountId);
    // BOTS-LAND (CPU_SEAT_REPLACEABLE_ADAPTATION): a CPU's seat is counted, and a joining player (never a watcher) may take it
    const replaceable = watching ? 0 : this.replaceableSeats(game.mediusWorldId);
    if (!seat && this.playerCount(game) - replaceable >= game.maxPlayers) return refused(S.WorldIsFull);
    // The players are capped at the row's IN MAX, MaxPlayers less the spectator slots (SVC-06's review; `playerSeats`).
    if (!watching && seat?.joinType !== JOIN_TYPE.Player && this.players(game) >= this.playerSeats(game.mediusWorldId)) return refused(S.WorldIsFull);
    const s = this.sessionOf(player);
    if (s.game !== null && s.game !== game.mediusWorldId) this.unseat(player.accountId);
    game.members.set(player.accountId, { accountId: player.accountId, name: player.name, joinType: watching ? JOIN_TYPE.Spectator : JOIN_TYPE.Player });
    s.game = game.mediusWorldId;
    if (game.gamePass !== null && (pass === game.gamePass || gamePasswordMatches(game.gamePass, req.gamePassword))) {
      this.shown.set(game, (this.shown.get(game) ?? new Set()).add(player.accountId));
    }
    return { status: S.Success, gameHostType: game.gameHostType, mediusWorldId: game.mediusWorldId, lobbyId: game.lobbyId };
  }

  // ---- for the bridge (SVC-07a) and the pages ----

  /**
   * The host's world report (WorldReport0, which has no reply): the record's fields as reported, checked as the create
   * is and as the host fills them (`FUN_002ef590` D:L191349-191407). Refused (Fail): another member's report (Horizon
   * keeps the host's name only, `Game.cs:352-361`), a field that does not fit, MinPlayers or MaxPlayers past 16 bits
   * (MaxPlayers at least 1), a world status the host does not send (staging, active, closed: D:L191397-191407), a GF1
   * other than the game's room (the client sends the room it kept, D:L191394). Refused (GameNameExists): a rename onto
   * another live game's name (the list merges its records by name, `FUN_002e2b00` D:L184350). Refused (OT.R16): a
   * change onto a map not offered, the map being GameLevel or, when GameLevel is 0, GameStats byte 8 (`FUN_002e1d50`
   * D:L183890-183891); a report keeping the recorded map is not judged by the offer, which may have moved since (LATER
   * 66, the review's L1: with no local host it is the live hosts' union, and a host gone silent must still report and
   * close its games). A closed world stays closed (`Game.cs:393`). Returns the status.
   */
  reportGame(accountId: number, mediusWorldId: number, report: GameReport): number {
    const game = this.games.get(mediusWorldId);
    if (!game || game.hostAccountId !== accountId || this.unconfirmed.has(mediusWorldId)) return S.Fail;   // SA-21: its hello first
    if (report.gameName !== undefined && !fits(report.gameName, LOBBY_WIDTHS.gameName, false)) return S.Fail;
    if (report.gameStats !== undefined && !isStats(report.gameStats)) return S.Fail;
    if (!REPORT_INTS.every((k) => report[k] === undefined || INT32(report[k]))) return S.Fail;
    if ((report.minPlayers !== undefined && !U16(report.minPlayers))
      || (report.maxPlayers !== undefined && (!U16(report.maxPlayers) || report.maxPlayers < 1))
      || (report.worldStatus !== undefined && !REPORTED_STATUSES.includes(report.worldStatus))
      || (report.genericField1 !== undefined && report.genericField1 !== game.room)) return S.Fail;
    if (!this.respawnRules && report.rulesSet !== undefined && (report.rulesSet & RULES_SET.AllowRespawn) !== 0) return RESPAWN_REFUSED_STATUS_PLACEHOLDER;
    let stats = report.gameStats !== undefined ? padStats(report.gameStats) : game.gameStats;
    // ROOM-BANS (the review of 2db545d0df): a CUSTOM game is made with EQlimit 0 and its bans checked against no preset
    // (`bansLeaveEverySlot`); a report naming one would put it over them (Shotguns only over three banned shotguns: no
    // primary, the pistol slot full). Its byte 5 is held at 0, the rest taken. Byte 5 of the 'D' form (`gameStatsD`) is
    // the raw byte 5 whenever it can be set ('D', 'C', 'B'; an 'A' or older reads 0 there).
    if (game.bans && gameStatsD(stats)[5] !== 0) stats = `${stats.slice(0, 10)}00${stats.slice(12)}`;
    const level = mapLevel(report.gameLevel ?? game.gameLevel, stats);
    if (game.variants?.length && (this.noEvent || !variantOffered(72, false))) {
      const slots = explicitPlaylist(gameStatsD(stats), levelStem(level));
      if (game.variants.some(i => slots[i] === CROSSROADS_XMAS.stem)) return MAP_NOT_OFFERED_STATUS_PLACEHOLDER;
    }
    if (level !== mapLevel(game.gameLevel, game.gameStats) && !this.offersLevel(level)) return MAP_NOT_OFFERED_STATUS_PLACEHOLDER;
    if (report.gameName !== undefined && report.gameName !== game.gameName
      && (this.nameTaken(report.gameName, new Set([game.mediusWorldId])) || (!this.kept(game) && this.nameReserved(report.gameName)))) {
      return S.GameNameExists;                                           // FF-1 (FF.R5): nor onto an FF lobby's held name
    }
    const closed = game.worldStatus === WORLD_STATUS.Closed;
    for (const k of REPORT_INTS) {
      const v = report[k];
      if (v !== undefined) game[k] = v;
    }
    if (closed) game.worldStatus = WORLD_STATUS.Closed;
    if (report.gameName !== undefined) game.gameName = report.gameName;
    game.gameStats = stats;
    this.onDescriptor(mediusWorldId);                                    // SA-21: a placed game's row kept
    return S.Success;
  }

  /**
   * Whether a GameLevel may be played: 0 (the console's create, none chosen yet) or a default map offered
   * (FIRST_RELEASE_MAPS) -- narrowed by the maps the server plays (`offered`, NB-7's served rule), or with none handed
   * in by `MAPS`; never widened past the eight (OT.R58; V13-2, V13-3, DF-14).
   */
  offersLevel(level: number): boolean {
    if (level === 0) return true;
    const stem = levelStem(level);
    if (!this.allCreateGameMaps && !(FIRST_RELEASE_MAPS as readonly string[]).includes(stem)) return false;
    if (this.offered) return this.offered().some((m) => m.toUpperCase() === stem);
    return this.maps.length === 0 || this.maps.includes(stem);
  }

  /** Trusted host's completed-map position; duplicate/stale reports cannot advance it twice. */
  rotateMap(id: number, stem: string, rotation: MapRotation): boolean {
    const game = this.games.get(id);
    if (!game) return false;
    const maps = explicitPlaylist(gameStatsD(game.gameStats), `MP${game.gameLevel}`);
    const prior = game.rotation ?? { index: 0, serial: 0 };
    if (!validRotation(rotation, maps.length) || rotation.serial <= prior.serial
      || rotation.index !== (prior.index + rotation.serial - prior.serial) % maps.length
      || maps[rotation.index] !== stem || !this.offersLevel(Number(stem.slice(2)))) return false;
    game.gameLevel = Number(stem.slice(2));
    game.rotation = { ...rotation };
    this.onDescriptor(id);
    return true;
  }

  /** A game's record (no passwords), or null. */
  game(mediusWorldId: number): GameRecord | null {
    const g = this.games.get(mediusWorldId);
    if (!g) return null;
    const { gamePass: _p, spectatorPass: _s, members: _m, banned: _b, lobbyId: _l, ffLobby: _f, opLobby: _o, ...record } = g;
    return { ...record };
  }

  /**
   * SA-21: a game's descriptor (its record, its passwords' salted hashes, its banned accounts in order), or null.
   * LATER 820: with its share id (`lobbyId`).
   */
  descriptor(mediusWorldId: number): GameDescriptor | null {
    const g = this.games.get(mediusWorldId);
    const record = this.game(mediusWorldId);
    if (!g || !record) return null;
    const pass = (p: GamePassword | null): GamePassword | null => (p ? { salt: p.salt, hash: p.hash } : null);
    return { record, gamePass: pass(g.gamePass), spectatorPass: pass(g.spectatorPass), banned: [...g.banned].sort((a, b) => a - b), lobbyId: g.lobbyId };
  }

  /**
   * SA-21 (P2: the rebuild at central's open): a placed game made again from its descriptor (`descriptor`, kept on its
   * split row) -- its record, its passwords' hashes, its banned accounts; no seat yet, and unconfirmed: not listed, not
   * joinable, until its host's hello confirms it (`confirmGame`). Refused (false) when a game of that id is here already,
   * or (SA-54 ROOMS-LISTED) when its room is one this service does not list: no game is made again in a hidden room.
   * LATER 820: its share id is the descriptor's (`lobbyId`) when that is a share id's form (`isLobbyId`, the link route's
   * check) and no other game here holds it; else -- absent (an older build's descriptor), malformed or taken -- a fresh one.
   */
  restoreGame(d: GameDescriptor): boolean {
    const id = d.record.mediusWorldId;
    if (this.games.has(id)) return false;
    if (!this.listsRoom(d.record.room)) return false;
    const pass = (p: GamePassword | null): GamePassword | null => (p ? { salt: p.salt, hash: p.hash } : null);
    const kept = d.lobbyId;
    const lobbyId = typeof kept === 'string' && isLobbyId(kept) && !this.worldOfLobby.has(kept) ? kept : this.takeLobbyId();
    this.games.set(id, {
      ...d.record, worldStatus: WORLD_STATUS.PendingCreation, gamePass: pass(d.gamePass), spectatorPass: pass(d.spectatorPass),
      members: new Map(), banned: new Set(d.banned), lobbyId,
      // FF-1 (FF.R4): an FF lobby's host is the system account, never handed on -- so its descriptor names it one
      ...(d.record.hostAccountId === FF_SYSTEM_HOST_ACCOUNT_ADAPTATION ? { ffLobby: true as const } : {}),
    });
    this.bindLobby(id, lobbyId);
    this.unconfirmed.add(id);
    return true;
  }

  /**
   * SA-54 ROOMS-LISTED: whether a game of this room may be here -- no room (null), or a room this service lists. A room
   * the setting no longer lists (`CENTRAL_BRIEFING_ROOMS` narrowed across a restart) answers false.
   */
  listsRoom(room: number | null): boolean {
    return room === null || this.rooms.some((r) => r.id === room);
  }

  /** SA-21: whether a game made again at central's open still awaits its host's hello (`restoreGame`). */
  awaitingHello(mediusWorldId: number): boolean {
    return this.unconfirmed.has(mediusWorldId);
  }

  /**
   * SA-21 (P3: the confirmation at the host's hello): a game made again at the open takes its seats from its host's
   * report -- each a member in the report's order and its account's lobby session seated in it (an account seated in
   * another game since the open is passed by) -- its host (a player among them, told as a hand-over is; else the host
   * stays as it was) and its launch state (active once launched, else staging), and is listed. The review's F3: with no
   * seat left it ends, as an unrestarted game ends at its last leave (`unseat`); the re-check's M1: a host not among its
   * seats is gone (`hostGone`, the unrestarted rule). Answers whether it was confirmed.
   */
  confirmGame(mediusWorldId: number, seats: readonly GameMember[], o: { host: number | null; launched: boolean }): boolean {
    const game = this.games.get(mediusWorldId);
    if (!game || !this.unconfirmed.delete(mediusWorldId)) return false;
    for (const m of seats) {
      if (game.members.has(m.accountId)) continue;
      const s = this.session(m.accountId);
      if (s.game !== null && s.game !== mediusWorldId) continue;
      s.game = mediusWorldId;
      s.name ??= m.name;
      game.members.set(m.accountId, { accountId: m.accountId, name: m.name, joinType: m.joinType });
    }
    // the review's F3; FF-1 (FF.R3): an FF lobby is kept with no seat (its system host is never one)
    if (game.members.size === 0 && !this.kept(game)) { this.endGame(mediusWorldId); return true; }   // OPL: nor an operator's lobby
    game.worldStatus = o.launched ? WORLD_STATUS.Active : WORLD_STATUS.Staging;
    if (!this.kept(game) && o.host !== null && o.host !== game.hostAccountId && game.members.get(o.host)?.joinType === JOIN_TYPE.Player) {
      game.hostAccountId = o.host;
      this.onEvent({ kind: 'host', mediusWorldId, accountId: o.host });
    }
    // the re-check's M1: a host not among the seats is gone, as an unrestarted game's host leaves (`hostGone`): a launched
    // game its host keeps plays on, a placed one with players waits for its match server's hand-on (`mirrorHost`), one
    // with no player left ends
    if (!this.kept(game) && !game.members.has(game.hostAccountId)) {   // FF-1, OPL: the system host is no seat, and not gone
      this.hostGone(mediusWorldId);
      if (!this.games.has(mediusWorldId)) return true;
    }
    this.onDescriptor(mediusWorldId);                                    // SA-21: its row kept as confirmed
    return true;
  }

  /** A game's seats, in join order. */
  members(mediusWorldId: number): GameMember[] {
    return [...(this.games.get(mediusWorldId)?.members.values() ?? [])].map((m) => ({ ...m }));
  }

  /**
   * The players a game seats: its row's IN MAX, min(MaxPlayers - spectator slots, 16), the slots GameStats byte 4
   * (`FUN_002e2ce0` D:L184423-184426, D:L184437); 0 for no such game. The joins past it are WorldIsFull.
   */
  playerSeats(mediusWorldId: number): number {
    const g = this.games.get(mediusWorldId);
    return g ? Math.max(0, Math.min(g.maxPlayers - gameStatsD(g.gameStats)[4]!, GAME_PLAYERS_MAX)) : 0;
  }

  /**
   * The seat goes and nothing ends (SVC-07a): a started game whose host's socket closes plays on in its match room,
   * which the original's peer host could not do; the bridge ends the game when its room empties (research 159 §2).
   * GHOST-LOBBY (the re-review's BLOCKER): not even at its last member -- NCW-12's abandon return releases every seat as
   * left within ~0.15 s of the reopen and its players come back inside the host's 30 s hold (game 3587); a placed lobby
   * emptied so is ended by the placement's backstop (`EMPTY_PLACED_GAME_GRACE_MS_ADAPTATION`, `Placement.onReport`).
   */
  releaseSeat(accountId: number): void {
    const s = this.sessions.get(accountId);
    if (!s || s.game === null) return;
    const id = s.game;
    s.game = null;
    if (this.games.get(id)?.members.delete(accountId)) this.onEvent({ kind: 'unseated', mediusWorldId: id, accountId });
  }

  /**
   * LATER 224 SEAT-RECONCILE (product track, an adaptation): `accountId` out of `mediusWorldId` as its own leave takes it
   * out (`unseat`: the seat freed and told, the game ended with its last seat, a host's seat handed on) -- for a member of
   * a placed game its host never reported seated within `GAME_SEAT_UNSEEN_MS_ADAPTATION` (`placement.ts`). Answers whether
   * the account held that seat (false: nothing done).
   */
  unseatUnseen(mediusWorldId: number, accountId: number): boolean {
    if (this.sessions.get(accountId)?.game !== mediusWorldId || !this.games.get(mediusWorldId)?.members.has(accountId)) return false;
    this.unseat(accountId);
    return true;
  }

  /**
   * A read-only view for the modern UI's members route (`modernHttp.ts`, MU.R6; no model of its own): each room with the
   * accounts in it, by id, and each game the list shows (staging or active, as `gameList`) with the room it is in and
   * its seats -- unfiltered by any caller's filters. The ids are the caller's to resolve and never to send on.
   * LUI-11 (a labelled adaptation, product track): each seat with its side and whether it watches, from what is held
   * already -- the game's live report (`liveReport`, the one its live card reads) names a seat's side and flag; a seat
   * it does not name takes its flag from its own join type and has no side. One report read a game, no store read.
   */
  lobbyView(): {
    rooms: { mediusWorldId: number; name: string; locked: boolean; players: { accountId: number; name: string }[] }[];
    games: { mediusWorldId: number; name: string; room: number | null; locked: boolean; roomLocked: boolean; seats: (GameMember & { side: 'seal' | 'terrorist' | null; spectator: boolean })[] }[];
  } {
    const seatsOf = (g: Game) => {
      const roster = new Map((this.liveReport(g.mediusWorldId)?.roster ?? []).map((r) => [r.seat, r]));
      return [...g.members.values()].map((m) => {
        const r = roster.get(m.accountId);
        const spectator = r ? r.spectator : m.joinType === JOIN_TYPE.Spectator;
        return { ...m, side: spectator ? null : r?.team ?? null, spectator };
      });
    };
    return {
      // A room's seat names are the session's, set at the join: no store lookup per seat.
      rooms: this.rooms.map((r) => ({
        mediusWorldId: r.id, name: r.config.name, locked: r.config.password !== '',
        players: [...r.members].map((accountId) => ({ accountId, name: this.sessions.get(accountId)?.name ?? '' })),
      })),
      games: [...this.games.values()]
        .filter((g) => g.worldStatus === WORLD_STATUS.Staging || g.worldStatus === WORLD_STATUS.Active)
        .sort((a, b) => a.mediusWorldId - b.mediusWorldId)
        .map((g) => ({
          // A product view (MU.R6): "locked" is the game password's bit 0, as the list's PASS column reads it -- a spectator
          // password alone (bit 4, SPECTATOR_PASSWORD_SECURITY_BIT_READING) leaves it as it was before WATCH-JOIN W1.
          mediusWorldId: g.mediusWorldId, name: g.gameName, room: g.room, locked: (g.securityLevel & SECURITY_LEVEL.PlayerPassword) !== 0,
          roomLocked: (this.rooms.find((r) => r.id === g.room)?.config.password ?? '') !== '',
          seats: seatsOf(g),
        })),
    };
  }

  /**
   * SA-17 (SA.R4): a game's region -- its briefing room's (`RoomConfig.region`), the room it was created in (CreateGame1's
   * GenericField1, D:L190576); '' for a game of no room or a room with no region (any host).
   */
  regionOf(mediusWorldId: number): string {
    const room = this.games.get(mediusWorldId)?.room ?? null;
    return room === null ? '' : this.rooms.find((r) => r.id === room)?.config.region ?? '';
  }

  /** LATER 455 (OT.R84, an adaptation): a listed room's region by its world id ('' none); no such room, null. */
  roomRegionOf(roomId: number): string | null {
    const room = this.rooms.find((r) => r.id === roomId);
    return room ? room.config.region ?? '' : null;
  }

  /** SA-17: the rooms' regions, in the rooms' order (a room with none: ''). */
  roomRegions(): string[] {
    return this.rooms.map((r) => r.config.region ?? '');
  }

  /** The room an account is in, or null. */
  roomOf(accountId: number): number | null {
    return this.sessions.get(accountId)?.room ?? null;
  }

  /** SVC-18: the accounts in a room (its channel's members, a room's line's receivers: `chat.ts`), in join order; none for no such room. */
  roomMembers(roomId: number): number[] {
    return [...(this.rooms.find((r) => r.id === roomId)?.members ?? [])];
  }

  /** The game an account has a seat in, or null. */
  gameOf(accountId: number): number | null {
    return this.sessions.get(accountId)?.game ?? null;
  }

  /** Out of the room (the page leaves the briefing room; the socket closes). */
  leaveRoom(accountId: number): void {
    const s = this.sessions.get(accountId);
    if (!s || s.room === null) return;
    this.rooms.find((r) => r.id === s.room)?.members.delete(accountId);
    s.room = null;
  }

  /** The games an account hosts, seated in or not, by id: what the bridge ends with the host's socket. */
  gamesHostedBy(accountId: number): number[] {
    return [...this.games.values()].filter((g) => g.hostAccountId === accountId).map((g) => g.mediusWorldId).sort((a, b) => a - b);
  }

  /**
   * Out of the game (BACK; the socket's close): the seat goes, and every game the account hosts is handed on or ends,
   * seated in or not (`hostGone`, SVC-07b: the next player hosts an unstarted game; one with no player left ends -- a
   * created game whose host never joined it too, as Horizon closes a game its host never reached, `Game.cs:202`). A
   * game ends with its last member as well.
   */
  leaveGame(accountId: number): void {
    this.unseat(accountId);
    for (const id of this.gamesHostedBy(accountId)) this.hostGone(id);
  }

  /**
   * SVC-07b: the game's host is gone (its BACK, its logoff, its socket's close). A game the bridge keeps plays on
   * (`keepsGame`); a launched one (active) it does not keep ends, today's rule; before the launch the host's role passes
   * to the next player by join order (`HOST_SUCCESSOR_READING`, `bridge.ts`) with no message -- the original's
   * `Session_master_migration` (research wave C7 §1.4, C8 Q4) -- the game listed as it was; with no player left (only
   * watchers, or nobody) it ends.
   */
  hostGone(mediusWorldId: number): void {
    const game = this.games.get(mediusWorldId);
    if (!game || this.keepsGame(mediusWorldId) || this.unconfirmed.has(mediusWorldId)) return;   // SA-21: its host's hello decides
    if (this.kept(game)) return;                                         // FF-1 (FF.R3), OPL: the system host never leaves
    const next = this.successorOf(game);
    if (next === null) { this.endGame(mediusWorldId); return; }
    if (this.placed(mediusWorldId)) return;                              // SA.R13: the match server hands it on (`mirrorHost`)
    game.hostAccountId = next;
    this.onEvent({ kind: 'host', mediusWorldId, accountId: next });
    // One game a host (the console is in one game at a time, GAMES_PER_HOST_PLACEHOLDER): the successor sits in this
    // game, so every other game it hosts and the bridge does not keep -- one it created and never entered -- is left
    // as a host leaves it, handed on in its turn or ended with no player in it (the review of 2026-10-04, finding 1).
    for (const other of this.gamesHostedBy(next)) if (other !== mediusWorldId) this.hostGone(other);
  }

  /**
   * Whom a game's host role passes to (`HOST_SUCCESSOR_READING`): none once it is active (launched); else the first
   * player in join order whose game seat is live (`liveSeat`, the bridge's: a page seated in the match room), else the
   * first player in join order (a member whose page never said hello is taken only when no player is seated); never a
   * watcher, never the host itself. Null: no player left.
   */
  private successorOf(game: Game): number | null {
    if (game.worldStatus === WORLD_STATUS.Active) return null;
    const players = [...game.members.values()].filter((m) => m.joinType === JOIN_TYPE.Player && m.accountId !== game.hostAccountId);
    const seated = players.find((m) => this.liveSeat(game.mediusWorldId, m.accountId));
    return (seated ?? players[0])?.accountId ?? null;
  }

  /** The game ends: off the list, every seat freed. */
  endGame(mediusWorldId: number): void {
    const game = this.games.get(mediusWorldId);
    if (!game) return;
    this.onGameEnding?.(mediusWorldId);
    this.dropLobby(mediusWorldId);
    this.games.delete(mediusWorldId);
    this.unconfirmed.delete(mediusWorldId);
    for (const id of game.members.keys()) {
      const s = this.sessions.get(id);
      if (s && s.game === mediusWorldId) s.game = null;
      this.onEvent({ kind: 'unseated', mediusWorldId, accountId: id });
    }
    this.onEvent({ kind: 'ended', mediusWorldId });
  }

  /**
   * SA-6 (SA.R13, SA.R21 (b)): a placed game's host as its match server handed it on (`hostHandOver`), mirrored -- only a
   * player seated in the game, never a watcher; told as a hand-over is (`host`). Answers whether the record changed.
   */
  mirrorHost(mediusWorldId: number, accountId: number): boolean {
    const game = this.games.get(mediusWorldId);
    const member = game?.members.get(accountId);
    if (!game || !member || member.joinType !== JOIN_TYPE.Player || game.hostAccountId === accountId) return false;
    if (this.kept(game)) return false;                                   // FF-1 (FF.R3, FF.R11), OPL: no human hosts it
    game.hostAccountId = accountId;
    this.onEvent({ kind: 'host', mediusWorldId, accountId });
    this.onDescriptor(mediusWorldId);                                    // SA-21: a placed game's row kept
    return true;
  }

  /** SA-6: whether the account is refused the game (`banFromGame`): the re-token's PlayerBanned. */
  isBanned(mediusWorldId: number, accountId: number): boolean {
    return this.games.get(mediusWorldId)?.banned.has(accountId) ?? false;
  }

  /**
   * Refuses the account's later joins of the game with PlayerBanned (-972; the vote's removal, V22; SVC-23): the bridge
   * calls it for a seat a passed team vote removed (the room's `onRemoved`, SVC-23e, research 264 section 4). Held on the
   * game's record, so it ends with the game (GAME_BAN_LIFE_PLACEHOLDER).
   */
  banFromGame(mediusWorldId: number, accountId: number): void {
    const game = this.games.get(mediusWorldId);
    if (!game || game.banned.has(accountId)) return;
    game.banned.add(accountId);
    this.onDescriptor(mediusWorldId);                                    // SA-21: a placed game's row kept
  }

  /**
   * SEAT_CLAIM_ADAPTATION (a service adaptation with no original -- the original keeps a watcher a spectator for good,
   * research 314 R314.1, R314.7; the owner's word, 2026-11-24): a member the match server seated as a player from the
   * spectators' queue (the room's `onPromoted`: a watcher's claim, or a playing joiner past the players) marked a player
   * -- its later JoinGame and its reconnect's seat play, and the game list counts it among the players. Idempotent;
   * nothing for an account that is no member. Answers whether the record changed.
   */
  markPlayer(mediusWorldId: number, accountId: number): boolean {
    const member = this.games.get(mediusWorldId)?.members.get(accountId);
    if (!member || member.joinType === JOIN_TYPE.Player) return false;
    member.joinType = JOIN_TYPE.Player;
    this.onDescriptor(mediusWorldId);                                    // SA-21: a placed game's row kept
    return true;
  }

  /**
   * HS-033 (SEAT_CLAIM_ADAPTATION; no original): whether a member may be given a player's place from the waiting line --
   * what `joinGame` asks of a player and not of a watcher, as it stands now: not banned, a rank the game admits, and the
   * game's own password shown at a join of it (every watcher's was where none is set for watchers alone; else kept in memory
   * only, so after central restarts such a watcher joins again to be served). The host, and a member who plays already, may.
   */
  mayPlay(mediusWorldId: number, accountId: number): boolean {
    const game = this.games.get(mediusWorldId), member = game?.members.get(accountId);
    if (!game || !member || game.banned.has(accountId)) return false;
    if (member.joinType === JOIN_TYPE.Player || game.hostAccountId === accountId) return true;
    return rankAdmitsGame(gameStatsD(game.gameStats)[7]!, this.rankTier(accountId))
      && (game.gamePass === null || game.spectatorPass === null || this.shown.get(game)?.has(accountId) === true);
  }

  /**
   * SA-16: the accounts holding a lobby session now -- from the first lobby call to the account session's end (a logout,
   * a takeover, the lifetime, or the idle expiry, up to `SESSION_SILENT_MS_READING`: a killed tab stays counted up to
   * 5 minutes), a player in a game included (SELECT UNIVERSE's USERS, `serverTexts.ts` `UNIVERSE_USERS_PLACEHOLDER`).
   */
  sessionCount(): number {
    return this.sessions.size;
  }

  /**
   * The session ends (logoff, the socket's close): out of its game and its room, its filters gone. `keepGame` (HS-085,
   * `GameBridge.keepsSeat`): the account signed in again while its game's host holds its seat -- the game kept.
   */
  logoff(accountId: number, keepGame = false): void {
    if (keepGame) { this.leaveRoom(accountId); this.sessions.get(accountId)?.filters.clear(); return; }
    this.leaveGame(accountId);
    this.leaveRoom(accountId);
    this.sessions.delete(accountId);
  }

  // ---- inside ----

  private session(accountId: number): Session {
    let s = this.sessions.get(accountId);
    if (!s) this.sessions.set(accountId, (s = { room: null, game: null, filters: new Map() }));
    return s;
  }

  /**
   * LNS (the owner, 2026-11-11: the players card read "1 ONLINE / +1 more" for a player signed in and still in the menus;
   * an adaptation, product track): a lobby call's session, named by the account's name the call already carries -- from
   * its first call (the menus' game list, a filter, a create, a seat by a lobby link), not only at JOIN CHANNEL -- so
   * the LIVE lists name every session they count. The name is the list's only (`playerNames`); nothing on the wire.
   */
  private sessionOf(player: LobbyPlayer): Session {
    const s = this.session(player.accountId);
    s.name = player.name;
    return s;
  }

  /** LINK-1: a fresh share id, retried when the generator collides or the text is not a lobby id. */
  private takeLobbyId(): string {
    for (let n = 0; n < 8; n++) {
      const id = this.lobbyIds();
      if (/^[A-Za-z0-9_-]{10,22}$/.test(id) && !this.worldOfLobby.has(id)) return id;
    }
    let id = randomBytes(12).toString('base64url');
    while (this.worldOfLobby.has(id)) id = randomBytes(12).toString('base64url');
    return id;
  }

  private bindLobby(world: number, lobbyId: string): void {
    this.lobbyOfWorld.set(world, lobbyId);
    this.worldOfLobby.set(lobbyId, world);
  }

  private dropLobby(world: number): void {
    const id = this.lobbyOfWorld.get(world);
    if (id !== undefined) this.worldOfLobby.delete(id);
    this.lobbyOfWorld.delete(world);
  }

  /**
   * LINK-1: the live game a share id names, or null (unknown, ended, closed, or still awaiting its host's hello).
   * The record's name and counts only -- no member's name, no account id. `maxPlayers` is the room's player seats
   * (`playerSeats`: MaxPlayers less the spectator slots, GameStats byte 4, `FUN_002e2ce0` D:L184423-184426), never the
   * game's MaxPlayers, which counts the spectator slots in (CREATE GAME's players + spectators: a 16-player room with 8
   * slots is 24) -- the lobby-cap fold (the owner, 2026-11-11: "the matches say /24 ... please cap at the room limit").
   * `players` is the people in player seats and `watching` the watchers, apart (`LOBBY_LINK_SEATED_ADAPTATION`).
   */
  lobbyLink(id: string): { gameName: string; gameLevel: number; gameStats: string; securityLevel: number; worldStatus: number; players: number; maxPlayers: number; watching: number; respawn: boolean; variants?: readonly number[] } | null {
    const world = this.worldOfLobby.get(id);
    if (world === undefined) return null;
    const g = this.games.get(world);
    if (!g || this.unconfirmed.has(world)) return null;
    if (g.worldStatus !== WORLD_STATUS.PendingCreation && g.worldStatus !== WORLD_STATUS.Staging && g.worldStatus !== WORLD_STATUS.Active) return null;
    const seats = this.playerSeats(world);
    const { players, watching } = this.seatedAndWatching(g, seats);
    return {
      gameName: g.gameName, gameLevel: g.gameLevel, gameStats: g.gameStats, securityLevel: g.securityLevel,
      worldStatus: g.worldStatus, players, maxPlayers: seats, watching, respawn: this.lobbyLinkRespawn(world),
      ...(g.variants?.length ? { variants: [...g.variants] } : {}),
    };
  }

  /**
   * DGR A2 (MISSION OT.R137): whether game `world` plays with RESPAWN on -- its RulesSet's `AllowRespawn` on a lobby that
   * offers respawn (OT.R71) -- so its card names the rules it plays (`lobbyData.ts` `modeWord`: a respawn Desert Glory
   * game says SUPPRESSION, `DESERT_GLORY_RESPAWN_ADAPTATION`). False for a game it does not hold.
   */
  lobbyLinkRespawn(world: number): boolean {
    const g = this.games.get(world);
    return !!g && this.respawnRules && (g.rulesSet & RULES_SET.AllowRespawn) !== 0;
  }

  /**
   * `LOBBY_LINK_SEATED_ADAPTATION`: of a game's count (`playerCount`: its room's players and watchers, else its seats),
   * the people in player seats and the watchers -- the live roster's watchers when its host has reported one, else the
   * game's own list's (`gameListColumns`) -- the players never past `seats` (the row's IN MAX).
   */
  private seatedAndWatching(g: Game, seats: number): { players: number; watching: number } {
    const total = this.playerCount(g);
    const roster = this.liveReport(g.mediusWorldId)?.roster;
    if (roster) {
      const watching = Math.min(roster.filter((r) => r.spectator).length, total);
      return { players: Math.min(total - watching, seats), watching };
    }
    const d = gameStatsD(g.gameStats);
    const spec = Math.min(total, d[3]!);
    return { players: Math.max(0, Math.min(total - spec, seats)), watching: Math.min(spec, d[4]!) };
  }

  /**
   * LIVE-1 (product track): every live game `lobbyLink` answers, with its share id, in the games' own order (the
   * `games` map's insertion order). Read-only.
   */
  lobbyLinks(): { id: string; view: NonNullable<ReturnType<RoomService['lobbyLink']>> }[] {
    const out: { id: string; view: NonNullable<ReturnType<RoomService['lobbyLink']>> }[] = [];
    for (const world of this.games.keys()) {
      const id = this.lobbyOfWorld.get(world);
      const view = id === undefined ? null : this.lobbyLink(id);
      if (id !== undefined && view) out.push({ id, view });
    }
    return out;
  }

  /**
   * LCM-3 (product track, an adaptation): the live view's members of the game a share id names -- each seat of its live
   * report in the report's order, named as central seated it (else its session's name; cut as the lists cut a name,
   * `capName`), with the report's side and watcher flag, its medal (`liveMedal`) and tag (`liveTag`). Null when the id
   * names no live game (`lobbyLink`'s rule) or its report has no roster (an older host). Every name, the password
   * game's too: what is served is the route's to decide (LCM-4b). Read-only.
   */
  liveRoster(id: string): LiveMember[] | null {
    const live = this.liveOf(id);
    const roster = live?.report.roster;
    if (!live || !roster) return null;
    return roster.map((r) => ({
      name: capName(live.game.members.get(r.seat)?.name ?? this.sessions.get(r.seat)?.name ?? ''),
      side: r.team, spectator: r.spectator, medal: this.liveMedal(r.seat), tag: this.liveTag(r.seat),
    }));
  }

  /**
   * LATER 854 (LCM-LB; product track, an adaptation): a live game's CPU seats (`replaceableSeats`, BOTS-LAND's
   * `CPU_SEAT_REPLACEABLE_ADAPTATION`) -- counted in its `players` (`LOBBY_LINK_SEATED_ADAPTATION`), named in no roster (a
   * report lists the human seats) -- so the live card draws their seats and `/api/live` says how many; 0 when the id
   * names no live game (`lobbyLink`'s rule). Read-only.
   */
  liveBots(id: string): number {
    return this.lobbyLink(id) === null ? 0 : this.replaceableSeats(this.worldOfLobby.get(id)!);
  }

  /** LCM-3: a live game's rounds (each side's wins, the round, the wins that end it); null in respawn, unreported, or no live game. */
  liveRounds(id: string): { seal: number; terrorist: number; current: number; toWin: number } | null {
    const r = this.liveOf(id)?.report.rounds;
    return r ? { ...r } : null;
  }

  /** LCM-3: a live respawn game's side totals; null in classic, unreported, or no live game. */
  liveRespawnScore(id: string): { seal: number; terrorist: number } | null {
    const r = this.liveOf(id)?.report.respawnScore;
    return r ? { ...r } : null;
  }

  /** LCM-3: a live game's next map by its public name (`mapDisplayName`, MN-1's one table); null with none, unreported, or no live game. */
  liveNextMap(id: string): string | null {
    const stem = this.liveOf(id)?.report.nextMap;
    if (!stem) return null;
    // LATER 1799 (b): the next position's variant (`nextRotation`'s index) when that position is the reported stem's
    const world = this.worldOfLobby.get(id);
    const record = world === undefined ? null : this.game(world);
    if (record) {
      const playlist = explicitPlaylist(gameStatsD(record.gameStats), `MP${record.gameLevel}`);
      const next = ((record.rotation?.index ?? 0) + 1) % playlist.length;
      if (playlist[next]?.toUpperCase() === stem.toUpperCase()) return mapVariantLabel(stem, this.gameVariantAt(world!, next));
    }
    return mapDisplayName(Number(stem.slice(2)));
  }

  /**
   * LCM-13 (LCM.R17 (b); product track, an adaptation): the game id of the live game a share id names (`lobbyLink`'s rule),
   * or null -- the lobby link's `LiveGameIdReader`, through which `/api/live` names a lobby's open match. Read-only.
   */
  liveGameId(id: string): number | null {
    return this.lobbyLink(id) === null ? null : this.worldOfLobby.get(id)!;
  }

  /** LCM-3: a live game's match start (the host's clock, epoch ms); null before its first round, unreported, or no live game. */
  liveMatchStartedAt(id: string): number | null {
    return this.liveOf(id)?.report.matchStartedAt ?? null;
  }

  /**
   * LIVE-1 (product track): the names of the sessions `sessionCount` counts, in session order, each through `capName`
   * (controls out, 48 code points) as the lists show a name. Every lobby call names its session (LNS, `sessionOf`), and
   * a host's report names a session it seats (`confirmGame`); one whose report carried no name is skipped, so the list
   * can still be shorter than the count. Read-only.
   */
  playerNames(): string[] {
    return this.playerList().map((p) => p.name);
  }

  /**
   * LNS-G (the owner in seat e4, 2026-11-12 ~02:25Z, on LNS's F2: "2. yes with a guest name (forge) symbol"): `playerNames`' list,
   * each with whether it is a Forge guest's session (a negative account id, `guestId.ts` `isGuestId`), for the
   * players card's mark alone -- `/api/live` keeps its plain names. Read-only.
   */
  playerList(): { name: string; guest: boolean }[] {
    const out: { name: string; guest: boolean }[] = [];
    for (const [accountId, s] of this.sessions) if (s.name !== undefined) out.push({ name: capName(s.name), guest: isGuestId(accountId) });
    return out;
  }

  /** LCM-3: the live game a share id names (`lobbyLink`'s rule) and its live report, or null for either missing. */
  private liveOf(id: string): { game: Game; report: LiveReport } | null {
    if (this.lobbyLink(id) === null) return null;
    const world = this.worldOfLobby.get(id)!;
    const game = this.games.get(world)!;
    const report = this.liveReport(world);
    return report ? { game, report } : null;
  }

  private playerCount(game: Game): number {
    return this.livePlayers(game.mediusWorldId) ?? game.members.size;
  }

  /** The seats taken as players. */
  private players(game: Game): number {
    return [...game.members.values()].filter((m) => m.joinType !== JOIN_TYPE.Spectator).length;
  }

  /** The seat's leaving: out of its game, which ends with its last seat; a host's seat hands the game on (`hostGone`). */
  private unseat(accountId: number): void {
    const s = this.sessions.get(accountId);
    if (!s || s.game === null) return;
    const game = this.games.get(s.game);
    s.game = null;
    if (!game) return;
    if (game.members.delete(accountId)) this.onEvent({ kind: 'unseated', mediusWorldId: game.mediusWorldId, accountId });
    if (game.members.size === 0) { if (!this.kept(game)) this.endGame(game.mediusWorldId); }   // FF-1 (FF.R3), OPL: kept
    else if (game.hostAccountId === accountId) this.hostGone(game.mediusWorldId);
  }

  /** FF-1 (FF.R5): whether a name, as the list draws it (`drawnName`: up to "$~"), is an FF lobby's held name -- or (OPL) an operator's lobby's. */
  private nameReserved(name: string): boolean {
    const drawn = drawnName(name);
    return this.reservedNames().some((n) => n === drawn) || this.operatorNames().some((n) => n === drawn);
  }

  /** FF-1, OPL: a game central keeps open itself -- an FF lobby or an operator's lobby: its system host never leaves, nor is handed on. */
  private kept(game: Game): boolean {
    return game.ffLobby === true || game.opLobby === true;
  }

  /** Whether a live game (not closed or inactive: `MediusManager.cs:257`) other than `except` holds the name. */
  private nameTaken(name: string, except: ReadonlySet<number>): boolean {
    return [...this.games.values()].some((g) => !except.has(g.mediusWorldId) && g.gameName === name
      && g.worldStatus !== WORLD_STATUS.Closed && g.worldStatus !== WORLD_STATUS.Inactive);
  }

  private passes(game: Game, f: SetFilterRequest, session: Session): boolean {
    if (f.filterField === FILTER_FIELD.LobbyWorldId && LOBBY_WORLD_FILTER_READING === 'session-room') {
      return session.room === null || game.room === session.room;
    }
    const field: Record<number, number> = {
      [FILTER_FIELD.PlayerCount]: this.playerCount(game), [FILTER_FIELD.MinPlayers]: game.minPlayers,
      [FILTER_FIELD.MaxPlayers]: game.maxPlayers, [FILTER_FIELD.GameLevel]: game.gameLevel,
      [FILTER_FIELD.PlayerSkillLevel]: game.playerSkillLevel, [FILTER_FIELD.RulesSet]: game.rulesSet,
      [FILTER_FIELD.GenericField1]: game.genericField1, [FILTER_FIELD.GenericField2]: game.genericField2,
      [FILTER_FIELD.GenericField3]: game.genericField3, [FILTER_FIELD.LobbyWorldId]: game.mediusWorldId,
    };
    const value = field[f.filterField];
    if (value === undefined) return false;
    const [lhs, rhs] = FILTER_COMPARISON_READING === 'field-op-baseline' ? [value, f.baselineValue] : [f.baselineValue, value];
    switch (f.comparisonOperator) {
      case COMPARISON.LessThan: return lhs < rhs;
      case COMPARISON.LessThanOrEqual: return lhs <= rhs;
      case COMPARISON.EqualTo: return lhs === rhs;
      case COMPARISON.GreaterThanOrEqual: return lhs >= rhs;
      case COMPARISON.GreaterThan: return lhs > rhs;
      case COMPARISON.NotEquals: return lhs !== rhs;
      default: return false;
    }
  }
}

// ---- the client's reading of the lists (transcribed for ONL-11 and ONL-12, and for B_43's columns) ----

/**
 * A GameStats field brought up to the client's 'D' record (0x28 bytes), as `FUN_002f7d90` (D:L196759-196877) does
 * before it keeps it at the list record's +0x19a: 'D' as is; 'C' (0x27 bytes) gains a zero byte 7; 'B' (0x26) a zero
 * byte 6; 'A' (0x25) a zero byte 5; anything else is the oldest form, its bytes 0, 1, 3, 4 and 5.. made 'A'. The 'D'
 * bytes the lists read: 3 (spectators in), 4 (spectator slots), 7 (rank bits), 8 (the map when GameLevel is 0).
 */
export function gameStatsD(hex: string): Buffer {
  const raw = Buffer.alloc(LOBBY_WIDTHS.gameStats);
  Buffer.from(hex, 'hex').copy(raw);
  const up = (src: Buffer): Buffer => {
    const out = Buffer.alloc(0x28);
    switch (src[0]) {
      case 0x44: src.copy(out, 0, 0, 0x28); return out;
      case 0x43: out[0] = 0x44; src.copy(out, 1, 1, 7); out[7] = 0; src.copy(out, 8, 7, 0x27); return out;
      case 0x42: { const c = Buffer.alloc(0x28); c[0] = 0x43; src.copy(c, 1, 1, 6); c[6] = 0; src.copy(c, 7, 6, 0x26); return up(c); }
      case 0x41: { const b = Buffer.alloc(0x28); b[0] = 0x42; src.copy(b, 1, 1, 5); b[5] = 0; src.copy(b, 6, 5, 0x25); return up(b); }
      default: {
        const a = Buffer.alloc(0x28);
        a[0] = 0x41; a[1] = src[0]!; a[2] = src[1]!; a[3] = src[3]!; a[4] = src[4]!;
        src.copy(a, 5, 5, 0x25);
        return up(a);
      }
    }
  };
  return up(raw);
}

/** The map a list record names, as the client takes it: GameLevel, else GameStats byte 8 (`FUN_002e1d50` D:L183890-183891). */
function mapLevel(gameLevel: number, gameStatsHex: string): number {
  return gameLevel !== 0 ? gameLevel : gameStatsD(gameStatsHex)[8]!;
}

/** A 0xeb entry's map for the pages (`levelStem` names its stem): GameLevel, else GameStats byte 8 (`FUN_002e1d50` D:L183890-183891). */
export function gameEntryLevel(e: GameListEntry): number {
  return mapLevel(e.gameLevel, e.gameStats);
}

/**
 * SVC-14a (web research 161 §4): the layout of a room's eligible-rank bits, GenericField1's low four bits. Bit n-1
 * admits rank tier n: `CanJoinRoom`'s body `FUN_002e34e0` (D:L184706-184712) answers 1 when the four bits are 0, or
 * when bit `tier - 1` is set, the tier being `FUN_002eae20`'s (research 155 §2.3: four tiers); the list draws icon n
 * for bit n-1 (`FUN_002e3cc0` D:L185011-185046), the `ROOMLIST` IMAGE columns' `TEXTURES[n]` -- `Medal_Blue`,
 * `Medal_Bronze`, `Medal_Silver`, `Medal_Gold` -- and research 155 §2.3 names the tiers ENSIGN, LIEUTENANT,
 * LT. COMMANDER, CAPTAIN. The high half orders the list (`FUN_002e3f80`).
 */
export const ROOM_RANK_BITS = [
  { bit: 1, tier: 1, rank: 'ENSIGN' }, { bit: 2, tier: 2, rank: 'LIEUTENANT' }, { bit: 4, tier: 3, rank: 'LT. COMMANDER' }, { bit: 8, tier: 4, rank: 'CAPTAIN' },
] as const;

/**
 * SVC-14 (W10.R3; web research 261 §10): whether a room admits a tier -- `CanJoinRoom`'s body `FUN_002e34e0`
 * (D:L184705-184712): the room's GenericField1 low four bits (its record's +0x34, D:L184707) admit every tier when 0,
 * else the tier whose bit `tier - 1` is set, the shift's count masked to five bits (D:L184709) -- so tier 0 asks bit 31,
 * which no room's four bits hold. The high half orders the list and restricts nothing.
 */
export function rankAdmitsRoom(genericField1: number, tier: number): boolean {
  const bits = genericField1 & 0xf;
  return bits === 0 || (bits & (1 << ((tier - 1) & 0x1f))) !== 0;
}

/**
 * SVC-14: whether a game admits a tier -- `GameRejectsRank` (`FUN_002f8bc0` D:L197421-197429) through `FUN_002e3490`
 * (D:L184663-184668): the list record's byte +0x1a1, GameStats byte 7 of the 'D' record (`gameStatsD`; the record kept
 * at +0x19a), tested whole -- every tier when it is 0, else the tier whose bit `tier - 1` is set; high bits alone admit
 * no tier, as the row draws no icon for them (`gameRankIcons`). A game the console does not find is not rejected
 * (D:L197421-197422): the service's own GameNotFound answers first.
 */
export function rankAdmitsGame(byte7: number, tier: number): boolean {
  const bits = byte7 & 0xff;
  return bits === 0 || (bits & (1 << ((tier - 1) & 0x1f))) !== 0;
}

/** The rooms list's rank icons (1..4), `ROOM_RANK_BITS`: every one when GenericField1's low four bits are 0, else one per bit set (`FUN_002e3cc0` D:L185011-185046). */
export const roomEligibleRanks = (bits: number): number[] => [1, 2, 3, 4].filter((n) => (bits & 0xf) === 0 || (bits & (1 << (n - 1))) !== 0);
const roomRankIcons = roomEligibleRanks;
/**
 * The GAME row's rank icons (1..4): every one when the whole of GameStats byte 7 is 0, else one per low bit set -- so
 * a byte of high bits only draws none (`FUN_002e2ce0` D:L184465-184492, the byte tested whole, not its nibble).
 */
const gameRankIcons = (byte: number): number[] => [1, 2, 3, 4].filter((n) => byte === 0 || (byte & (1 << (n - 1))) !== 0);

/**
 * A name as the engine's text setter draws it: up to the first "$~" (`FUN_00363830` D:L261214-261243 ends the text
 * there). The host's world report names its game `<name>$~<room>` (the s4 slice, line 14: `test$~Channel 1`) and
 * B_43's row shows "test"; that the list's cell reaches this setter is the reading (the call through the list widget,
 * `FUN_00386460`, is not traced: research 154 §8).
 */
export function drawnName(name: string): string {
  const cut = name.indexOf('$~');
  return cut < 0 ? name : name.slice(0, cut);
}

/** One row of the briefing room's games list, B_43's columns. */
export interface GameListColumns {
  inPlayers: number; maxIn: number; spectators: number; maxSpectators: number; name: string;
  /** 0 empty, 1 / 2 / 3 by GenericField2 below 300 / below 600 / above: B_43 draws 3 as its red dot. */
  ping: number;
  /** 1 open, 0 with a password (the icon index the row adds). */
  pass: number;
  /** 1 not a clan game, 0 a clan game. */
  clan: number;
  ranks: number[];
}

/**
 * A 0xeb entry as `FUN_002e2ce0` (D:L184391-184506) draws its row: the name up to "$~" (`drawnName`); IN =
 * min(players - spectators, MAX), MAX = min(MaxPlayers - spectator slots, 16) (D:L184423-184426), SPEC =
 * min(spectators, slots), SPEC MAX = the slots (spectators = min(players, 'D' byte 3), slots = byte 4: D:L184417-184437);
 * PING 0 for no players, else by GenericField2 below 300 / below 600 / above (D:L184438-184452); PASS by SecurityLevel
 * bit 0 (D:L184453-184458); CLAN by GenericField3 (D:L184459-184464); the rank icons by the whole of byte 7
 * (D:L184465-184492). The client's own filters (`FUN_002e3080`, ONL-15, parked) are not applied here.
 */
export function gameListColumns(e: GameListEntry): GameListColumns {
  const d = gameStatsD(e.gameStats);
  const slots = d[4]!;
  const spec = Math.min(e.playerCount, d[3]!);
  const maxIn = Math.min(e.maxPlayers - slots, GAME_PLAYERS_MAX);
  const g2 = e.genericField2;
  return {
    inPlayers: Math.min(e.playerCount - spec, maxIn), maxIn, spectators: Math.min(spec, slots), maxSpectators: slots, name: drawnName(e.gameName),
    ping: e.playerCount === 0 ? 0 : g2 < 300 ? 1 : g2 < 600 ? 2 : 3,
    pass: (e.securityLevel & 1) === 0 ? 1 : 0, clan: e.genericField3 === 0 ? 1 : 0, ranks: gameRankIcons(d[7]!),
  };
}

/** One row of the BRIEFING ROOMS list (A_47's columns). */
export interface RoomListRow { name: string; players: number; ranks: number[] }

const CLAN_ROOM = '+Clan - ';
/** `FUN_00198b80`: the bytes compared with A-Z folded to a-z. */
function caseless(a: string, b: string): number {
  const x = a.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const y = b.replace(/[A-Z]/g, (c) => c.toLowerCase());
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * The 0xed entries as `FUN_002e3cc0` (D:L184974-185056) draws them, in `FUN_002e3f80`'s order (D:L185059-185088):
 * GenericField1's high half, then the name's length, then the name without case. A room whose name opens "Medius" is
 * not drawn; a "+Clan - " room only when it is the player's own clan's ("+Clan - %s", S:0x3f3e38; clans are parked,
 * OT.R6). Each row: the name, the players, the rank icons of GenericField1's low four bits (`roomRankIcons`).
 */
export function roomListRows(entries: readonly ChannelListEntry[], clanName?: string): RoomListRow[] {
  const listed = entries.filter((e) => e.status === S.Success && e.lobbyName !== '');
  listed.sort((a, b) => ((a.genericField1 >>> 16) - (b.genericField1 >>> 16))
    || (Buffer.byteLength(a.lobbyName) - Buffer.byteLength(b.lobbyName))
    || caseless(a.lobbyName, b.lobbyName));
  return listed
    .filter((e) => !e.lobbyName.startsWith(CLAN_ROOM) || (clanName !== undefined && e.lobbyName === `${CLAN_ROOM}${clanName}`))
    .filter((e) => !e.lobbyName.startsWith('Medius'))
    .map((e) => ({ name: e.lobbyName, players: e.playerCount, ranks: roomRankIcons(e.genericField1) }));
}
