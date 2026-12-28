import { MAX_PLAYERS } from '../../viewer/src/net/protocol';
import { BOT_MAPS } from '../../match/src/botGates';
import { FF_SYSTEM_HOST_ACCOUNT_ADAPTATION, LOBBY_STATUS, LOBBY_WIDTHS, RULES_SET, WORLD_STATUS, drawnName, levelStem, type RoomService, type SystemGameRequest } from './lobby';
import type { PlaceOnly, Placement } from './placement';
import { BRIEFING_ROOMS_SETTING, BRIEFING_ROOM_NAMES_READING, briefingRoomDisplayName, roomRegion, type BriefingRoomName } from './rooms';

/**
 * FF-1 (`docs/plans/2026-10-27-ff-respawn-247-lobby.md`, FF.R3-FF.R5, FF.R12): **the FF lobby's seeder** -- central's
 * own Frostfire respawn game, kept open around the clock. **Product track, an adaptation throughout** (OT.R53, OT.R27):
 * the original's online had neither server-hosted games nor CPU players, so every value here is the port's and named
 * `FF_*_ADAPTATION`; nothing a round does changes.
 *
 * At central's start and at each poll of its configuration (`FfLobbies.poll`), each configured FF lobby that does not
 * exist is made (`RoomService.createSystemGame`, the system host, the `ffLobby` flag) and placed on a host through
 * `Placement.place` with no page's world report (a player's game waits for its creator's first report naming a map,
 * `bridge.ts` `worldReport`); once placed it is listed (staging), as a placed game is at its creator's report. A game
 * made again from its descriptor at central's open (`Placement`'s rebuild, SA-21) is the FF lobby still: it is kept,
 * never made twice. An FF lobby lives only on a host: with none placeable (or every host refusing) the game is ended,
 * none is made in central's process, and the next poll tries again. Everything of the match server (FF-2) is not here.
 *
 * FF-6 (FF.R7): **the operator's controls**. The configuration is DATA_DIR's `ff-lobbies.json` (`cli/ff.ts`, read at
 * each poll through `lobbies`): a lobby `closed` is never seeded; a lobby's `end` (written by `ff close` and `ff move`)
 * ends its game once -- at once with `--now`, else **once the lobby is human-free** (FF.R7 amended): the first poll (each
 * second, central's sweep) at which no game of the name is in a match (its world status not `Active`) and no human is
 * seated in staging (`RoomService.members` empty). Placement mirrors the status from its host's report
 * (`Placement.onReport`: `launched` -> Active, else Staging), so a match under way when the end is read plays out, and so
 * does a staging lobby with a human waiting; the end follows the last human's leave (or the match's end with none seated).
 * A game with no match and no human when the end is read is ended at that poll. An end carried out is told back
 * (`ended`: the file's `end` cleared, under its lock), never carried out twice. A `move` is an end and a reseed: the
 * new pin is the file's, and the reseed is placed on it (FF-3).
 *
 * FF-3 (FF.R6): **the pin and its fallback**. Every FF lobby is placed only on a host at central's own release, never one
 * in SA-49's grace (`Placement.place` reads the game's `ffLobby` flag). A lobby with no pin is placed as FF-1 placed it
 * (OT.R147, REGION_ONLY_PLACEMENT_ADAPTATION: the room's region alone, never "then any"). A pinned lobby (`pin`, a host's NAME or hostId resolved through the directory,
 * `Placement.hostIdOf`) is placed on its pin while the pin is eligible; when it is not (silent or down, draining or
 * revoked, at another release or in SA-49's grace, full, or unknown), the seeder waits `FF_PIN_WAIT_MS_ADAPTATION` (60 s)
 * from the moment it first saw the lobby missing and its pin not placeable, making no game meanwhile, then places it on
 * another eligible host of US CENTRAL only (`FF_LOBBY_REGION_ADAPTATION`; WM-3: of the set room's region, `FfLobbiesOptions.room`; the pin asked first if it is eligible again),
 * never another region's; none -> tried again at the next seeds, with the back-off. **Back to the pin**: at every poll
 * (each second), a lobby running off its pin is ended and seeded again on the pin once the pin is eligible and the lobby
 * is human-free (`humanFree`: no game of the name `Active`, no member) -- FF-6's end-and-reseed, at once; never while a
 * human is seated or a match plays. An operator's end not yet carried out takes precedence.
 *
 * FF-7 (FF.R10): **the update-aware close** (`updateCloses`): an FF game on a host whose reported release is not central's
 * is ended at its match's end (not at human-free -- the dispatcher's reading, the owner may overturn), and re-placed by
 * FF-3's logic above.
 *
 * FF-10: **the quiet wait**. While no host is eligible for the lobby under the order it would be placed with (no pin: the
 * room's region alone, OT.R147; a pin: the pin while it is of that region, then US CENTRAL only), the seeder makes nothing
 * -- no `createSystemGame` (central's map offer is empty before a host's hello and would refuse it), no game id, no back-off failure -- and says so once at INFO ("waits"). The next
 * poll looks again; a host becoming eligible is seeded and placed as before.
 */

/**
 * FF-1, FF-6 (FF.R7's list, `ff-lobbies.json`'s entries; an adaptation): one FF lobby -- its name; the host it is pinned
 * to, by NAME or hostId (FF-3: placed there while it is eligible, FF.R6); `closed` (`ff close`: never seeded until
 * `ff open`); and an `end` not yet carried out (`ff close`, `ff move`). ROT-247 (Scotho, 2026-10-31; the 24/7 lobby's
 * adaptation): `maps`, the lobby's play list -- absent, `FF_LOBBY_MAPS_DEFAULT_ADAPTATION` (`['MP2']`, every entry written
 * before it); each a `BOT_MAPS` stem, at most `FF_LOBBY_MAPS_MAX` (`ffLobbyMapsError`). The game is made on `maps[0]` and
 * the list written into its GameStats' play list (`ffGameStats`), which the original's rotation reads.
 */
export interface FfLobbyConfig { name: string; pin?: string; closed?: true; end?: FfLobbyEnd; maps?: string[] }

/** FF-6: an end the operator asked for -- its own id (one end, carried out once), and whether at once (`--now`) or once the lobby is human-free. */
export interface FfLobbyEnd { id: string; now: boolean }

/**
 * FF-6 (`ff list`'s live columns, an adaptation): a configured lobby as this central sees it now -- its game, the host it
 * runs on, its humans (the game's members), its CPUs (its host's reported `bots`), whether a match is under way, and
 * whether an end asked for is not yet carried out. Null where central does not know (no game; no report).
 */
export interface FfLobbyLive {
  name: string; closed: boolean; pin: string | null; game: number | null; hostId: string | null; host: string | null;
  humans: number | null; cpus: number | null; inMatch: boolean | null; ending: boolean;
}

/**
 * FF.R12 (an adaptation): **the code's seed default is empty** -- with no configuration given, no central seeds an FF lobby
 * (the owner's go-live word, H348, opens the first one).
 */
export const FF_LOBBIES_DEFAULT_ADAPTATION: readonly FfLobbyConfig[] = [];

/** FF.R5 (an adaptation): the first FF lobby's name, the owner's row H346's default meanwhile. */
export const FF_LOBBY_NAME_DEFAULT_ADAPTATION = 'FROSTFIRE 24/7';

/** FF.R4 (an adaptation, the owner's FF.R1 "FROSTFIRE RESPAWN"): Frostfire, `MP2` -- a SUPPRESSION mission (type 5), the respawn rule's maps. */
export const FF_LOBBY_MAP_ADAPTATION = 'MP2';

/** ROT-247 (an adaptation): an entry with no `maps` plays FF.R4's one map, as every lobby did before the play list. */
export const FF_LOBBY_MAPS_DEFAULT_ADAPTATION: readonly string[] = [FF_LOBBY_MAP_ADAPTATION];

/**
 * ROT-247: the longest play list -- not a new value: the GameStats play list's own window, bytes 8 to 39 that
 * `explicitPlaylist` (`match/src/playlist.ts`) reads (research 192 §3.8, `FUN_002f8120` D:L196971) and `validRotation`'s
 * default length, 32.
 */
export const FF_LOBBY_MAPS_MAX = 32;

/**
 * ROT-247: why `maps` is no FF lobby's play list, or null -- a list of 1 to `FF_LOBBY_MAPS_MAX` stems, each one of
 * `BOT_MAPS` (`match/src/botGates.ts`: an FF lobby is its CPUs, and `RoomBots.for` admits these maps alone; H314, the
 * owner's Vigilance word of 2026-10-29; Desert Glory by DGR A4, OT.R137). A stem may repeat (the play list allows it).
 */
export function ffLobbyMapsError(maps: unknown): string | null {
  if (!Array.isArray(maps) || maps.length === 0) return `an FF lobby's maps are a list of at least one map`;
  if (maps.length > FF_LOBBY_MAPS_MAX) return `an FF lobby's maps are at most ${FF_LOBBY_MAPS_MAX} (the play list's places)`;
  if (!maps.every((m) => typeof m === 'string' && BOT_MAPS.includes(m))) return `an FF lobby's maps are each one of ${BOT_MAPS.join(', ')} (the maps with CPUs)`;
  return null;
}

/** ROT-247: a lobby's play list -- its `maps`, or the default's one map. */
export const ffLobbyMaps = (l: FfLobbyConfig): readonly string[] => l.maps ?? FF_LOBBY_MAPS_DEFAULT_ADAPTATION;

/**
 * FF.R4 (an adaptation): RESPAWN on (`RULES_SET.AllowRespawn`), friendly fire off (RulesSet bit 0 clear) -- the other
 * CREATE GAME options are H346's to set; this is the default meanwhile.
 */
export const FF_LOBBY_RULES_SET_ADAPTATION = RULES_SET.AllowRespawn;

/** FF.R4 (an adaptation): 16 places (`MAX_PLAYERS`, `viewer/src/net/protocol.ts`), no spectator slot. */
export const FF_LOBBY_PLACES_ADAPTATION = MAX_PLAYERS;

/**
 * FF.R4 (an adaptation, FF.R1's "host this in USCENTRAL"): the FF lobby's briefing room by default -- US CENTRAL, as it
 * always was. WM-3 (the weekend sprint's region move; an adaptation): which room is `FF_LOBBY_ROOM_SETTING`'s, read at
 * central's start (`main.ts`, beside `CENTRAL_BRIEFING_ROOMS`), so moving the lobby is an env edit and a restart.
 */
export const FF_LOBBY_ROOM_DEFAULT_ADAPTATION: BriefingRoomName = 'US CENTRAL';

/** FF.R4: the default room's region (`rooms.ts` `roomRegion`): `us-central`. A seeder given another room uses that room's. */
export const FF_LOBBY_REGION_ADAPTATION = roomRegion(FF_LOBBY_ROOM_DEFAULT_ADAPTATION);

/**
 * WM-3 (an adaptation): central's setting of the FF lobby's briefing room (`deploy/central/central.env.example`) -- one of
 * the disc's eight exactly spelled or its drawn name (OT.R78: EUROPE for EU WEST), and a room this central shows
 * (`CENTRAL_BRIEFING_ROOMS`). Unset or empty: `FF_LOBBY_ROOM_DEFAULT_ADAPTATION`.
 */
export const FF_LOBBY_ROOM_SETTING = 'CENTRAL_FF_LOBBY_ROOM';

/**
 * WM-3: `FF_LOBBY_ROOM_SETTING` read against the rooms this central shows (`listed`, `CENTRAL_BRIEFING_ROOMS`' reading
 * names). Unset or empty: the default -- kept even where it is not shown, as before (the seeder then finds no room and
 * says so), with a `warn` for the start's log. A name not of the eight, more than one name, or a room not shown: an error
 * naming it (central's start stops, exit 2, as for its other settings).
 */
export function ffLobbyRoomSetting(value: string | undefined, listed: readonly string[]): { room: BriefingRoomName; warn?: string } | { error: string } {
  const given = (value ?? '').split(',').map((n) => n.trim()).filter((n) => n !== '');
  if (given.length === 0) {
    const room = FF_LOBBY_ROOM_DEFAULT_ADAPTATION;
    return listed.includes(room) ? { room }
      : { room, warn: `${FF_LOBBY_ROOM_SETTING} is unset: the FF lobby's room is ${room}, which is not listed (${BRIEFING_ROOMS_SETTING}); no FF lobby is seeded until a listed room is named` };
  }
  if (given.length > 1) return { error: `${FF_LOBBY_ROOM_SETTING} names one room; it names ${given.length}` };
  const name = given[0]!;
  const room = BRIEFING_ROOM_NAMES_READING.find((n) => n === name || briefingRoomDisplayName(n) === name);
  if (room === undefined) return { error: `${FF_LOBBY_ROOM_SETTING} names '${name}', not a briefing room (the rooms: ${BRIEFING_ROOM_NAMES_READING.join(', ')})` };
  if (!listed.includes(room)) {
    return { error: `${FF_LOBBY_ROOM_SETTING} names '${name}', a room this central does not show (${BRIEFING_ROOMS_SETTING} lists ${listed.join(', ') || 'none'}): list it there too, or name a listed room` };
  }
  return { room };
}

/**
 * FF-6, WM-3 (an adaptation): the longest FF lobby name in `room` -- the game name's field (`LOBBY_WIDTHS.gameName`, 64
 * bytes with its NUL) less the room's separator `$~` and the room's drawn name, so the name central makes
 * (`<name>$~<room>`, `make`) always fits: 51 in US CENTRAL, the longest drawn name of the eight (so 51 fits every room).
 * The `ff` command and its reader hold every name to US CENTRAL's 51 (`cli/ff.ts` `FF_LOBBY_NAME_MAX_ADAPTATION`), whatever
 * room is set, so a name fits after any move.
 */
export const ffLobbyNameMax = (room: BriefingRoomName): number => LOBBY_WIDTHS.gameName - 1 - '$~'.length - briefingRoomDisplayName(room).length;

/**
 * FF.R4 (an adaptation): how often a running central polls its FF configuration and seeds what is missing -- the hosts
 * file's own poll (`hostStore.ts` `HOSTS_FILE_POLL_MS_ADAPTATION`, 2 s) is for an edit; an FF lobby's re-seed after its
 * host is lost already waits out `HOST_GONE_GRACE_MS` (20 s), so 5 s keeps a seed attempt (a game id and a placement's
 * asks) to one in five seconds a lobby while no host takes it.
 */
export const FF_LOBBY_POLL_MS_ADAPTATION = 5_000;

/**
 * FF-1's review F2 (an adaptation): the longest wait between two seed attempts of a lobby no host takes. Each attempt
 * burns a stored game id and a placement's asks of every host (and a refusal's log line each), so a lobby that fails is
 * tried again after `FF_LOBBY_POLL_MS_ADAPTATION` (5 s), then twice that each time, to this cap (5, 10, 20, 40, 60, 60 ...
 * s); one that is placed starts over. A minute is FF.R2's own unit of waiting (FF-3's pin wait, 60 s).
 */
export const FF_LOBBY_RETRY_MAX_MS_ADAPTATION = 60_000;

/**
 * FF-3 (`docs/plans/2026-10-27-ff-respawn-247-lobby.md`, FF.R6; **an adaptation**, product track -- the original's online
 * had no server-hosted game; FF.R2's "a minute"): how long the seeder waits, from the moment it first sees a pinned lobby
 * missing and its pin not eligible, before it places the lobby on another host -- of US CENTRAL only
 * (`FF_LOBBY_REGION_ADAPTATION`): "US CENTRAL only" is the dispatcher's reading of the owner's "another central host"
 * (FF.R1's "host this in USCENTRAL"), never another region's; the owner may widen it (H348).
 */
export const FF_PIN_WAIT_MS_ADAPTATION = 60_000;

/**
 * FF-3 fold (the review's F1; **an adaptation**, product track -- the original had no server-hosted game): how long a lobby
 * placed off its pin stays where it is after the pin REFUSED it (eligible, yet it answered no or did not answer): "back to
 * the pin" (`backToPin`) is not tried again for that lobby until the pin has taken a game or this much time has passed
 * since the refusal. Without it a pin that is eligible but refuses would loop -- fallback, ended at the next poll, refused,
 * wait -- and the lobby would be up one second in sixty. The same dwell is the hysteresis for a pin that keeps going up
 * and down: a lobby is moved to a returning pin at most once a dwell. One minute, FF.R2's own unit of waiting (as
 * `FF_PIN_WAIT_MS_ADAPTATION`).
 */
export const FF_PIN_DWELL_MS_ADAPTATION = 60_000;

/**
 * CREATE GAME's own values the FF lobby takes (FF.R4: "CREATE GAME's defaults otherwise"), restated, not imported --
 * central does not import the page (`ui/src/screens/createGameCommands.ts`): the application id 0x28e8
 * (`CREATE_GAME_APPLICATION_ID`), MinPlayers 2, GF2 65000 (`CREATE_GAME_GENERIC_FIELD2`), the name's room separator "$~"
 * (`GAME_NAME_ROOM_SEPARATOR`), the created game's sort order 0x7f (`CREATED_GAME_SORT_ORDER`, GameStats byte 6).
 */
const CREATE = { applicationId: 0x28e8, minPlayers: 2, genericField2: 65000, separator: '$~', sortOrder: 0x7f } as const;

/**
 * FF.R13 (`docs/plans/2026-10-27-ff-respawn-247-lobby.md`; **the owner's ruling**, said in the controller's seat
 * (redotcom-5d), 2026-11-01, verbatim: "1 round x 10 min"): the 24/7 lobby's length -- 1 round of 10 minutes, written
 * where the original keeps a game's length, GameStats 'D'[1] (ROUND COUNT) and 'D'[2] (ROUND TIME, minutes; the join
 * writes it x 60 into `mp_max_round_time`, `FUN_002f83b0`). The FF lobby is a system game with no original; the layout is
 * the original's. Before it the two bytes were 0, and central's placement read them as its round defaults
 * (`PLACEMENT_ROUND_DEFAULTS`, 11 rounds of 6 minutes), which the host's room then played.
 */
export const FF_LOBBY_ROUNDS_RULING = 1;
/** FF.R13: the round's minutes ('D'[2]); see `FF_LOBBY_ROUNDS_RULING`. */
export const FF_LOBBY_ROUND_MINUTES_RULING = 10;

/**
 * The FF lobby's GameStats as a host's report carries a created game's (`gameLobbyCommands.ts` `created`): 'D'; rounds and
 * minutes FF.R13's (`FF_LOBBY_ROUNDS_RULING`, `FF_LOBBY_ROUND_MINUTES_RULING`); no spectator slot; no weapon restriction;
 * the sort order; no rank restriction; the play list from byte 8 (ROT-247: each map's level in order, zero-terminated --
 * `explicitPlaylist`'s reading; one map by default, as before).
 */
function ffGameStats(levels: readonly number[]): string {
  const d = Buffer.alloc(256);
  d[0] = 0x44;
  d[1] = FF_LOBBY_ROUNDS_RULING;
  d[2] = FF_LOBBY_ROUND_MINUTES_RULING;
  d[6] = CREATE.sortOrder;
  levels.forEach((level, i) => { d[8 + i] = level; });
  return d.toString('hex');
}

export interface FfLobbiesOptions {
  lobby: RoomService;
  placement: Placement;
  /** The FF configuration, read at each poll (FF-6: `ff-lobbies.json`, `cli/ff.ts`). Absent: `FF_LOBBIES_DEFAULT_ADAPTATION` (none). */
  lobbies?: () => readonly FfLobbyConfig[];
  log: (line: Record<string, unknown>) => void;
  now?: () => number;
  /** FF-6: an end carried out, told back (`main.ts`: the file's `end` cleared); called again at each poll while the configuration still holds it. */
  ended?: (name: string, id: string) => void;
  /** FF-6 (`status`): a game as its host last reported it (the directory's `reportedGame`): its CPUs. */
  reported?: (game: number) => { bots?: number } | null;
  /** FF-6 (`status`): a host's name by its id (the directory's). */
  hostName?: (hostId: string) => string | null;
  /** WM-3: the lobby's briefing room (`ffLobbyRoomSetting`). Absent: `FF_LOBBY_ROOM_DEFAULT_ADAPTATION`, US CENTRAL. */
  room?: BriefingRoomName;
}

export class FfLobbies {
  private readonly o: FfLobbiesOptions;
  private readonly lobbies: () => readonly FfLobbyConfig[];
  private readonly now: () => number;
  /** WM-3: the lobby's briefing room and its region (`FfLobbiesOptions.room`; US CENTRAL by default). */
  private readonly room: BriefingRoomName;
  private readonly region: string;
  /** The names being seeded now (made, their placement under way). */
  private readonly seeding = new Set<string>();
  /** Each name's last seed outcome logged, so a lobby no host takes logs once, not at every poll. */
  private readonly outcome = new Map<string, string>();
  /** The review's F2: each failing name's attempts since its last placement, and when it may be tried again. */
  private readonly retry = new Map<string, { failures: number; at: number }>();
  private polledAt: number | null = null;
  /** FF-6: each name's last end carried out (its id), so an end still in the configuration is never carried out twice. */
  private readonly done = new Map<string, string>();
  /** FF-3 (FF.R6): each pinned name missing with its pin not placeable -- since when (the 60 s wait runs from there). */
  private readonly pinWait = new Map<string, number>();
  /** FF-3 fold (F1): each pinned name whose pin, asked, did not take the game -- when. `backToPin` waits `FF_PIN_DWELL_MS_ADAPTATION` from it. */
  private readonly pinRefused = new Map<string, number>();

  constructor(o: FfLobbiesOptions) {
    this.o = o;
    this.lobbies = o.lobbies ?? (() => FF_LOBBIES_DEFAULT_ADAPTATION);
    this.now = o.now ?? Date.now;
    this.room = o.room ?? FF_LOBBY_ROOM_DEFAULT_ADAPTATION;
    this.region = roomRegion(this.room);
    o.lobby.reserveGameNames(() => this.lobbies().map((l) => l.name));   // FF.R5: held whether or not the lobby is up
  }

  /** FF-6 (`ff list`'s live columns): each configured lobby as this central sees it now. */
  status(): FfLobbyLive[] {
    const lobby = this.o.lobby;
    return this.lobbies().map((l) => {
      const game = this.gamesNamed(l.name)[0] ?? null;
      // LATER 3251: a game made again at central's open has no seat and no match on record until its host's hello: unknown, not empty
      const known = game !== null && !lobby.awaitingHello(game);
      const record = known ? lobby.game(game) : null;
      const where = game === null ? null : this.o.placement.where(game);
      const reported = game === null ? null : this.o.reported?.(game) ?? null;
      return {
        name: l.name, closed: l.closed === true, pin: l.pin ?? null, game, hostId: where?.hostId ?? null,
        host: where ? this.o.hostName?.(where.hostId) ?? null : null,
        humans: known ? lobby.members(game).length : null,
        cpus: reported ? reported.bots ?? 0 : null,
        inMatch: record ? record.worldStatus === WORLD_STATUS.Active : null,
        ending: l.end !== undefined && this.done.get(l.name) !== l.end.id,
      };
    });
  }

  /**
   * A poll (central's one-second sweep calls it): the operator's ends judged at every poll (FF-6: a match's end seen within
   * the second); a seed once `FF_LOBBY_POLL_MS_ADAPTATION` has passed since the last.
   */
  poll(): Promise<void> {
    this.ends();
    this.updateCloses();                                                 // FF-7: judged each second, as an end is
    const moved = this.backToPin();                                      // FF-3: judged each second, as an end is
    const now = this.now();
    if (!moved && this.polledAt !== null && now - this.polledAt < FF_LOBBY_POLL_MS_ADAPTATION) return Promise.resolve();
    this.polledAt = now;
    return this.seed();
  }

  /** Each configured FF lobby that does not exist made and placed; resolves once every placement begun here settled. */
  async seed(): Promise<void> {
    const runs: Promise<void>[] = [];
    const now = this.now();
    const lobbies = this.lobbies();
    // The re-look: a name gone from the configuration keeps no back-off.
    for (const name of [...this.retry.keys()]) if (!lobbies.some((l) => l.name === name)) this.retry.delete(name);
    for (const name of [...this.pinWait.keys()]) if (!lobbies.some((l) => l.name === name && l.pin !== undefined)) { this.pinWait.delete(name); this.pinRefused.delete(name); }
    for (const l of lobbies) {
      if (l.closed) { this.retry.delete(l.name); this.pinWait.delete(l.name); this.pinRefused.delete(l.name); continue; }   // FF-6: a closed lobby is never seeded
      if (this.seeding.has(l.name)) continue;
      if (this.exists(l.name)) { this.retry.delete(l.name); this.pinWait.delete(l.name); continue; }   // the re-look: found, no back-off
      if ((this.retry.get(l.name)?.at ?? -Infinity) > now) continue;   // the review's F2: backing off
      const invalid = ffLobbyMapsError(ffLobbyMaps(l));
      if (invalid) {
        this.said(l.name, 'unavailable', { level: 'warn', msg: invalid, name: l.name });
        continue;
      }
      const only = this.placeOnly(l, now);                             // FF-3 (FF.R6): the pin, its wait, its fallback
      if (only === null) continue;
      // The folds' re-look (1), (2): a THROW in a seed (the create, the placement) is that lobby's failure -- counted toward
      // its back-off and logged with its name -- never a rejection of the whole poll.
      runs.push(this.make(l, only).then((placed) => {
        if (!placed && l.pin !== undefined && !this.pinWait.has(l.name)) this.pinWait.set(l.name, now);   // FF-3: the pin did not take it
      }, (e: unknown) => {
        this.failed(l.name);
        this.o.log({ level: 'error', msg: 'FF lobby seed failed', name: l.name, error: e instanceof Error ? e.message : String(e) });
      }));
    }
    await Promise.all(runs);
  }

  /**
   * FF-3 (FF.R6): the FF lobby's stem, region and rule, as `make` creates it -- what the pin's eligibility is asked for.
   * OT.R147 (REGION-ONLY's re-review M1): asked as `Placement.place` narrows it -- the room's region alone (`regionOnly`) --
   * so a pin of another region is never eligible: the lobby takes the pin's wait and its fallback, as for any pin not
   * eligible, and `backToPin` never ends it on the room's host to reseed it there (a new game every dwell).
   */
  private pinEligible(l: FfLobbyConfig, hostId: string): boolean {
    return this.anyEligible(l, { hostId, ...(this.region !== '' ? { regionOnly: true } : {}) });
  }

  /**
   * FF-3 fold (E), generalised by FF-10: whether any host would be asked for the FF lobby under `only` -- the pin (`hostId`),
   * US CENTRAL alone (`regionOnly`), or (OT.R147) the room's region alone for a lobby with no pin, at central's release. Asked
   * before a game is made, so no id is used up for nothing and no create is refused (central's map offer comes from the hosts'
   * played maps, empty before a host's hello: `createSystemGame` would answer MAP_NOT_OFFERED_STATUS_PLACEHOLDER).
   * ROT-247: asked for the lobby's play list whole (`PlaceOnly.maps`), its first map the stem.
   */
  private anyEligible(l: FfLobbyConfig, only: PlaceOnly): boolean {
    const maps = ffLobbyMaps(l);
    const stem = levelStem(Number(maps[0]!.slice(2)));
    const respawn = (FF_LOBBY_RULES_SET_ADAPTATION & RULES_SET.AllowRespawn) !== 0;
    return this.o.placement.eligibleHosts(stem, this.region, respawn, true, { ...only, maps }).length > 0;
  }

  /**
   * FF-3 (FF.R6): where a missing lobby is placed now, or null to wait. No pin: placed with `{}` (`place` adds the room's
   * region, OT.R147), or (FF-10) null at once while no host of the room's region is eligible (`regionOnly`, as `place` will
   * narrow it) -- the next poll looks again, with no back-off counted. A pin eligible (of the room's region) and its wait
   * not over: the pin alone. A pin not eligible: the wait starts (or runs) -- null until `FF_PIN_WAIT_MS_ADAPTATION` has
   * passed; then US CENTRAL only (`regionOnly`), the pin asked first if it is eligible again.
   */
  private placeOnly(l: FfLobbyConfig, now: number): PlaceOnly | null {
    if (l.pin === undefined) {                                           // FF-10: no host can take it -- nothing made, nothing counted, said once
      // OT.R147: asked as `place` will narrow it -- the room's region alone -- so no game is made that placement refuses
      if (!this.anyEligible(l, this.region !== '' ? { regionOnly: true } : {})) {
        this.said(l.name, 'no host', { level: 'info', msg: 'FF lobby waits: no host can take it', name: l.name });
        return null;
      }
      return {};
    }
    const pin = this.o.placement.hostIdOf(l.pin);
    const ok = pin !== null && this.pinEligible(l, pin);
    const since = this.pinWait.get(l.name);
    const waited = since !== undefined && now - since >= FF_PIN_WAIT_MS_ADAPTATION;
    if (waited) {
      if (!this.anyEligible(l, { regionOnly: true })) {                  // FF-3 fold (E): no host of the room's region to ask -- no game made, no id burned
        this.said(l.name, 'no fallback host', { level: 'info', msg: `FF lobby waits: no ${this.room} host can take it`, name: l.name, pin: l.pin });
        return null;
      }
      return { regionOnly: true, ...(ok ? { first: pin } : {}) };
    }
    // FF-3 fold (F1): a pin that has refused this lobby and not since taken one is asked first, the fallback behind it at once
    // (no further minute down on a reseed). This checks only that the pin refused, not the dwell: `backToPin` already holds
    // an off-pin lobby for `FF_PIN_DWELL_MS_ADAPTATION`, and a seed reached inside it (the lobby lost meanwhile) loses
    // nothing by asking the pin first (the folds' re-look, low 1).
    if (ok && since === undefined && this.pinRefused.has(l.name) && this.anyEligible(l, { regionOnly: true })) return { regionOnly: true, first: pin };
    if (ok) return { hostId: pin };
    if (since === undefined) this.pinWait.set(l.name, now);
    this.said(l.name, 'pin wait', { level: 'info', msg: 'FF lobby waits for its pin', name: l.name, pin: l.pin, waitMs: FF_PIN_WAIT_MS_ADAPTATION });
    return null;
  }

  /**
   * FF-3 (FF.R6, "back to the pin"): each open pinned lobby running off its pin whose pin is eligible again and which is
   * human-free (`humanFree`) is ended, to be seeded again on the pin at once (FF-6's end and reseed). Never with a human
   * seated or a match under way; never over an operator's end not yet carried out (`ends`), nor a seed under way, nor a
   * game still being placed. Answers whether one was ended.
   */
  private backToPin(): boolean {
    let moved = false;
    for (const l of this.lobbies()) {
      if (l.closed || l.pin === undefined || this.seeding.has(l.name)) continue;
      if (l.end !== undefined && this.done.get(l.name) !== l.end.id) continue;
      const games = this.gamesNamed(l.name);
      if (games.length === 0) continue;
      const pin = this.o.placement.hostIdOf(l.pin);
      if (pin === null) continue;
      const hosts = games.map((g) => this.o.placement.where(g)?.hostId ?? null);
      if (hosts.some((h) => h === null) || hosts.every((h) => h === pin)) continue;   // placing, or on its pin
      const refused = this.pinRefused.get(l.name);
      if (refused !== undefined && this.now() - refused < FF_PIN_DWELL_MS_ADAPTATION) continue;   // FF-3 fold (F1): the pin refused it; not before the dwell
      if (!this.pinEligible(l, pin) || !this.humanFree(games)) continue;
      for (const g of games) this.o.lobby.endGame(g);
      this.pinWait.delete(l.name);
      this.retry.delete(l.name);
      moved = true;
      this.o.log({ level: 'info', msg: 'FF lobby back to its pin: ended off it, seeded again on it', name: l.name, games, pin: l.pin, hostId: pin });
    }
    return moved;
  }

  /** Whether an FF lobby of that name is here -- placed, being placed, or made again at the open and awaiting its host. */
  private exists(name: string): boolean {
    return this.gamesNamed(name).length > 0;
  }

  /** FF-6: the FF games of that name (one, but for a restart's edge), by id. */
  private gamesNamed(name: string): number[] {
    return this.o.lobby.ffLobbies().filter((id) => drawnName(this.o.lobby.game(id)?.gameName ?? '') === name);
  }

  /**
   * FF-6 (FF.R7 amended): the lobby is human-free -- no game of the name in a match (world status `Active`) and no human
   * seated in staging (`RoomService.members` empty for every game of the name). The system host is never a member.
   * A game made again at central's open and still awaiting its host's hello (`awaitingHello`) is not known to be free: its
   * record holds no seat and no match until then. A host that never comes back ends it (`Placement.sweep`), not this.
   */
  private humanFree(games: readonly number[]): boolean {
    return games.every((g) => !this.o.lobby.awaitingHello(g) && this.o.lobby.game(g)?.worldStatus !== WORLD_STATUS.Active && this.o.lobby.members(g).length === 0);
  }

  /**
   * FF-6 (FF.R7 amended): each configured end not yet carried out -- its lobby's game ended at once (`--now`), or once the
   * lobby is human-free: no match plays and no human is seated in staging (see the head of this file); then told back
   * (`ended`). A lobby whose seed is under way is judged at the next poll; one with no game has nothing to end (carried
   * out at once).
   */
  private ends(): void {
    const lobbies = this.lobbies();
    for (const name of [...this.done.keys()]) if (!lobbies.some((l) => l.name === name)) this.done.delete(name);
    for (const l of lobbies) {
      const end = l.end;
      if (!end) continue;
      if (this.done.get(l.name) === end.id) { this.o.ended?.(l.name, end.id); continue; }   // carried out: told again until cleared
      if (this.seeding.has(l.name)) continue;
      const games = this.gamesNamed(l.name);
      if (!end.now && !this.humanFree(games)) continue;                  // FF.R7 amended: waits for a match's end and the last human's leave
      for (const g of games) this.o.lobby.endGame(g);
      this.done.set(l.name, end.id);
      this.o.log({ level: 'info', msg: 'FF lobby ended by the operator', name: l.name, games, now: end.now, closed: l.closed === true });
      this.o.ended?.(l.name, end.id);
    }
  }

  /**
   * FF-7 (FF.R10; **an adaptation**, product track): **the update-aware close**. A host has an update pending when its
   * reported release is not central's (`Placement.hostLags`, the comparison FF-3 places by). Each FF game running on such a
   * host is ended -- FF-6's end path (`RoomService.endGame`, as `ends` and `backToPin` end one) -- at its MATCH'S END: the
   * first poll at which it is not in a match (world status not `Active`). A match under way plays out; a lobby sitting in
   * staging with no match is ended at the next poll, with a human seated or not. This is the dispatcher's reading, the owner
   * may overturn: FF.R10's match's end, not FF.R7's human-free -- the host's update is the reason (`update-host.sh` skips
   * while games run, so the FF lobby's game ending itself is what lets the host empty). The seeder then re-places the lobby
   * as FF-3 does (never on a host not at central's release: after the pin's 60 s wait, another US CENTRAL host; back to the
   * pin when the pin reports central's release again and the lobby is human-free, `backToPin`). Only FF games are looked at:
   * a player's game on the same host is never ended here. A seed under way, or a game still being placed, is judged later.
   */
  private updateCloses(): void {
    for (const l of this.lobbies()) {
      if (this.seeding.has(l.name)) continue;
      const closing = this.gamesNamed(l.name).filter((g) => {
        const host = this.o.placement.where(g)?.hostId;
        return host !== undefined && this.o.placement.lobbyCloses(host) && this.o.lobby.game(g)?.worldStatus !== WORLD_STATUS.Active;
      });
      if (closing.length === 0) continue;
      for (const g of closing) this.o.lobby.endGame(g);
      this.o.log({ level: 'info', msg: 'FF lobby ended for an update: its host reports another release than central\'s, or a deploy is announced', name: l.name, games: closing });
    }
  }

  /**
   * Makes and places the lobby `l` (FF-3: on the hosts `only` allows); answers whether it was placed. ROT-247: on its play
   * list's first map, the list whole in its GameStats (`ffGameStats`); `Placement.place` asks for every map of it.
   */
  private async make(l: FfLobbyConfig, only: PlaceOnly = {}): Promise<boolean> {
    const name = l.name;
    const lobby = this.o.lobby;
    const room = lobby.channelList(1, 999).find((r) => r.mediusWorldId > 0 && lobby.roomRegionOf(r.mediusWorldId) === this.region);   // WM-3: the set room's
    if (!room) { this.failed(name); this.said(name, 'no room', { level: 'warn', msg: 'FF lobby not seeded: its briefing room is not listed', name, region: this.region }); return false; }
    const levels = ffLobbyMaps(l).map((m) => Number(m.slice(2)));
    const level = levels[0]!;
    const req: SystemGameRequest = {
      applicationId: CREATE.applicationId, minPlayers: CREATE.minPlayers, maxPlayers: FF_LOBBY_PLACES_ADAPTATION, gameLevel: level,
      gameName: `${name}${CREATE.separator}${room.lobbyName}`, playerSkillLevel: 0, rulesSet: FF_LOBBY_RULES_SET_ADAPTATION,
      genericField1: room.mediusWorldId, genericField2: CREATE.genericField2, genericField3: 0, gameHostType: 0, gameStats: ffGameStats(levels),
    };
    const made = lobby.createSystemGame(req);
    if (made.status !== LOBBY_STATUS.Success) { this.failed(name); this.said(name, `refused ${made.status}`, { level: 'warn', msg: 'FF lobby not seeded: its create refused', name, status: made.status }); return false; }
    const id = made.mediusWorldId;
    this.seeding.add(name);
    try {
      let where: Awaited<ReturnType<Placement['place']>> | null;
      try {
        where = await (this.o.placement.place(id, levelStem(level), only) ?? Promise.resolve(null));
      } catch (e) {
        if (lobby.game(id)) lobby.endGame(id);                         // the re-look: no game left behind by a throw
        throw e;
      }
      const record = lobby.game(id);
      // FF-3 fold (F1): the pin was asked; did it take the game? A THROW from `place` (above) never gets here: no refusal is
      // recorded and FF-1's 5 -> 60 s back-off applies instead; a game ended while placing (`where` null) counts as a refusal,
      // which costs at most one dwell on the fallback (the folds' re-look, lows 2 and 3).
      const pinAsked = only.hostId ?? only.first;
      if (pinAsked !== undefined) {
        if (where && where.hostId === pinAsked) this.pinRefused.delete(name);
        else this.pinRefused.set(name, this.now());
      }
      if (where && record) {
        lobby.reportGame(FF_SYSTEM_HOST_ACCOUNT_ADAPTATION, id, { worldStatus: WORLD_STATUS.Staging });   // listed, as a placed game is
        this.outcome.set(name, 'placed');                                // each seed said, then a later failure said again
        this.retry.delete(name);                                         // the review's F2: placed, the back-off starts over
        this.o.log({ level: 'info', msg: 'FF lobby seeded', name, game: id, hostId: where.hostId });
        return true;
      }
      // no host took it: never made in central's process -- ended, tried again at the next poll
      if (record) lobby.endGame(id);
      this.failed(name);
      this.said(name, 'unplaced', { level: 'info', msg: 'FF lobby not seeded: no host placed it (tried again at each poll)', name });
      return false;
    } finally {
      this.seeding.delete(name);
    }
  }

  /** The review's F2: a failed attempt -- the next waits 5 s, then twice the last, up to `FF_LOBBY_RETRY_MAX_MS_ADAPTATION`. */
  private failed(name: string): void {
    const failures = (this.retry.get(name)?.failures ?? 0) + 1;
    const wait = Math.min(FF_LOBBY_RETRY_MAX_MS_ADAPTATION, FF_LOBBY_POLL_MS_ADAPTATION * 2 ** (failures - 1));
    this.retry.set(name, { failures, at: this.now() + wait });
  }

  /** A seed's outcome logged when it is not the name's last. */
  private said(name: string, outcome: string, line: Record<string, unknown>): void {
    if (this.outcome.get(name) === outcome) return;
    this.outcome.set(name, outcome);
    this.o.log(line);
  }
}
