/**
 * SVC-07a: a game's pre-match state as the original's GAME LOBBY (`dlgGameLobby`) holds it (research 159 §5) -- the
 * seats on each side, READY on each seat, the READY gate, the launch when every player is ready, the 80% countdown and
 * the host's forced launch. ONL-16a draws the screen; this is what the server holds and decides. Headless and
 * clock-free: the bridge (`bridge.ts`) feeds it the seats the match room gives and the pages' requests, and starts the
 * room's launch (`Room.launch`) from what it answers.
 *
 * On the console these rules run on the host (the session master: `IsSessionMaster`, the bytes 0x45a0c1 and 0x45a0c0)
 * over every seat's slot record (24 slots, `DAT_004414c0`): each client posts its own state -- the major game state at
 * +0x40, the minor at +0x41, 2 meaning READY (`FUN_002c5360` D:L166181-166213) -- and the host's per-frame
 * `FUN_002c3cf0` (D:L165312-165395) decides. Here the match server is that host for every game. The page's requests
 * (the match socket's `lobbyReady`, `switchTeams`, `launch`) stand for the buttons' commands: READY's `ReadyToLoad`
 * (`FUN_0027caf0`), SWITCH TEAMS' `SwitchSides` (`FUN_0027d100`), and `ForceMPLaunch` (`FUN_0027d070`).
 */

/**
 * "The READY button will be available in 30 seconds" (UIMnLOC 350): `AdvanceMPMission` (`FUN_00279490`, the lobby's
 * `check_loop` on its entry) sets the deadline the lobby counts down (game +200, `mp_45_sec_clock`) to now + 30 s while
 * `mp_game_over` is 0, else 45 s (D:L123856-123862) -- the 45 s is the lobby a full game returns to
 * (`READY_GATE_AFTER_MATCH_MS_READING`, ONL-20b). Each online console sets its own (the test is `DAT_0045a0c1`,
 * `IsNetwork`), so the gate runs from the seat's own entry. [reading]
 */
export const READY_GATE_MS_READING = 30_000;

/**
 * ONL-20b (research 309 R309.1, §2.2): the READY gate in the lobby a full game returned to -- `AdvanceMPMission`
 * (`FUN_00279490` D:L123856-123862) takes 45 000 ms when `mp_game_over` (the game +0x10's valve) is set -- the valve the
 * round's end reads as the game over (`FUN_002a9b30` D:L150634, D:L150661-150662); where it is cleared is not read
 * (research 309 §2.1). The room holds it on the host's seat from the return (`PreMatch.reopen`), as
 * `READY_GATE_SEATS_READING` holds the 30 s; in the original a seat entering the returned lobby later takes the 30 s.
 * [reading] Since 2026-11-14 the port lays it aside by the owner's ruling OT.R129 (`LOBBY_AFTER_MATCH_FREE_OWNER`): kept
 * here as the original's value, set on the seats at the return, and not enforced until the next launch -- for a seat
 * entering the returned lobby later too (`returnedFromMatch` lays aside every seat's gate, its 30 s included).
 */
export const READY_GATE_AFTER_MATCH_MS_READING = 45_000;

/**
 * READY_GATE_SEATS_READING: whose READY the gate (30 s, or 45 s after a full game) holds -- the session master's alone.
 * `dlgGameLobby`'s `Enable_SM_Launch` shows #350 only under `IsSessionMaster` and calls `SetupSessionMaster`, which keeps
 * PlayerReady disabled `WHILE mp_45_sec_clock != 0` and then enables it; a joiner takes `SetupNormalJoiner`, whose 10 s
 * `ClientDAReadyButton` count runs when `ComeFromBriefing == 0` -- the first entry from the BRIEFING ROOM
 * (`OnBriefingRoomstart` sets it 0) and the lobby a match returned to alike (research 309 R309.2) -- the page's script,
 * not the room's. `ReadyToLoad` itself (`FUN_0027caf0` D:L125595-125611) tests no
 * deadline but its own 5 s repeat. So the room refuses a joiner's READY only for that repeat
 * (`READY_REPEAT_MS_READING`), and the host's before its gate -- the room holding
 * the host to what its own screen enforces (the console's ReadyToLoad trusted the screen; here the room is the host,
 * an adaptation of where the rule is kept, not of the rule). ONL-18c's two-page walk found the joiner's first READY
 * refused under the old every-seat gate (web research 165 §8). [reading]
 */
export const READY_GATE_SEATS_READING = 'the session master only' as const;

/** READY is taken at most once per 5 s: `ReadyToLoad` keeps its next time at now + 5000 (`FUN_0027caf0` D:L125601-125611). [reading] */
export const READY_REPEAT_MS_READING = 5_000;

/** SWITCH TEAMS is asked at most once per 5 s: `SwitchSides` (`FUN_0027d100` D:L125824-125828). [reading] */
export const SWITCH_REPEAT_MS_READING = 5_000;

/**
 * LOBBY_AFTER_MATCH_FREE_OWNER (OT.R129: the owner's ruling, 2026-11-14, seat redotcom-8f, `socomlegacy/docs/MISSION.md`; a
 * departure from the original on his word, not the original's behaviour). His words: "There should be no restrictions
 * whatsoever when a match comes back to the lobby screen. All players should be able to ready up, switch teams, or change
 * things in the armory."; asked whether the launch countdown's lock and the clan games' team lock go too: "lauhnch
 * countdown and team lock in clan games should stay". From a match's return to the same game's lobby -- a full game's
 * (`matchReturned`) or an abandon's with enough players left (`matchAbandoned`) -- until that lobby's next launch
 * (`markLaunched`), the room lays aside: the host's READY gate and with it the host's START (`forceLaunch`):
 * `READY_GATE_AFTER_MATCH_MS_READING` (45 s), `READY_GATE_MS_READING` (30 s); READY's repeat (`READY_REPEAT_MS_READING`);
 * SWITCH TEAMS' repeat (`SWITCH_REPEAT_MS_READING`). Each stays the original's value, a reading, still enforced in a lobby no
 * match has come back to (its first entry, a reopen with no return). It keeps the launch countdown's lock
 * (`SWITCH_CLOSED_AT_COUNTDOWN_READING`), the clan games' team lock (`CLAN_SWITCH_CLOSED_READING`), the spectator's and the
 * seat's refusals, and the FF lobby's CPU spread (`FF_CPU_READY_SPREAD_MS_ADAPTATION`, the port's own). With the waits gone
 * an "Alternate teams" game (affiliation 4) could launch before its host's page asks the swap due after the game
 * (`SwapClanSides`: START, WAIT 5, FINISH), which `askSwap` refuses once launched; so the room launches nothing there --
 * every seat READY, or the host's START -- until that swap is asked or no longer due (the host at the return gone or
 * handed on), and at most `READY_GATE_AFTER_MATCH_MS_READING` from the return: `swapDueHost`, `swapDueUntil` -- the lapse re-deciding on the room's step (`swapLapse`). The page lays aside its own waits by the same ruling (ui `gameLobbyCommands.ts`).
 *
 * LOBBY-READY-DELAY (OT.R129 amended, the owner's words of 2026-11-23 relayed in the controller's seat: "not too long ago,
 * we removed the restrictions on buttons in the lobby between matches in the first x seconds. however, im noticing when
 * one readies up, they are still faced with a long delay before they are able to. whatever that delay si can go"): the
 * returned lobby's freedom also covers (1) the map rotation's loading gap -- a playlist game whose next map differs,
 * from the return while the next room loads through every player's rejoin after the 4021 close (central `bridge.ts`,
 * match `game.ts` `request`): READY and SWITCH TEAMS are taken there, not refused 'map-loading', while the launch is held
 * (`holdLaunch`: no decision launches or counts down) until the new room is in place and every pending player is back,
 * then decided once (`releaseLaunch`); the host's START stays refused 'map-loading' until the room is in place; and
 * (2) a page that enters the returned lobby afresh (a reload, a rejoin, every page after a rotation's 4021): the view
 * says so (`returned: true` while `returnedFromMatch` holds, our match server's own wire), and the page lays aside its
 * waits as a page that played the match does. The first entry keeps the original's gates.
 */
export const LOBBY_AFTER_MATCH_FREE_OWNER = 'OT.R129: from a match\'s return until the next launch, no READY or START gate and no READY or SWITCH TEAMS repeat; the countdown lock and the clan team lock stay' as const;

/**
 * SWAP_QUEUE_OWNER (WM.R21: the owner's ruling, 2026-11-15, the weekend plan `2026-11-14-weekend-mega.md`'s row WM-51 and
 * Log item (6), INTAKE sections 42, 43 and 56; research 432; a DEPARTURE from the original on his word, not the original's
 * behaviour). His rules as the plan records them: the button stays pressable when both teams are full; a press queues a
 * swap and pressing again cancels; READY ends a queued swap; everyone sees the mark; a queued SEAL and a queued Terrorist
 * trade at once; when somebody leaves, the first to have queued swaps; it expires when a switch happens, when the player
 * unqueues or when a match starts; it does not persist between lobbies; allowed in clan matches that allow switching.
 * The original (research 432 §1): the host's move `FUN_002c4290` (D:L165518-165570) moves the slot only while the far
 * side holds fewer than 8, else nothing; its answer `FUN_002baea0` (D:L160302-160320) is sent only on a move, so a refused
 * asker is told nothing. The original stays one constant away: a `PreMatch` built without its `swapQueue` flag (the
 * default; the Forge's lobby) queues nothing, and the press answers `sides` as before (`swapQueue.ts`'s `switchOrQueue`).
 */
export const SWAP_QUEUE_OWNER = 'WM.R21: a SWITCH TEAMS press at a full far side queues the asker; a queued SEAL and Terrorist trade; a freed seat takes its oldest asker' as const;

// RESPAWN-LONE-START (`RESPAWN_LONE_START_ADAPTATION`, `respawnLoneStart`): the rule and its record live in
// `respawnLoneStart.ts` (the room imports it there: a published file may not import this one); re-exported here.
import { RESPAWN_LONE_START_ADAPTATION, respawnLoneStart } from './respawnLoneStart';
export { RESPAWN_LONE_START_ADAPTATION, respawnLoneStart };

/**
 * SWAP_QUEUE_COUNTDOWN_RULED (the merge controller's ruling (a) under WM.R21, 2026-11-15; the owner's to overturn): an ask
 * stands through the launch countdown and nothing moves while it runs (`swapQueueRunnable`); a press under it is refused
 * `countdown` (`SWITCH_CLOSED_AT_COUNTDOWN_READING`); the countdown called off, the queue runs; the launch ends every ask.
 */
export const SWAP_QUEUE_COUNTDOWN_RULED = 'an ask stands through the countdown; nothing moves under it; the launch ends it' as const;

/**
 * SWAP_QUEUE_READY_RULED (the merge controller's ruling (b) under WM.R21, 2026-11-15; the owner's to overturn): a press from
 * a READY seat never queues -- `sides` at a full far side, a normal move otherwise. The original's screen agrees: READY's
 * `CycleReadyButton` disables SWITCH TEAMS (research 432 §2).
 */
export const SWAP_QUEUE_READY_RULED = 'a READY seat\'s press never queues' as const;

/**
 * SWAP_QUEUE_REPEAT_RULED (the merge controller's ruling (c) under WM.R21, 2026-11-15; the owner's to overturn): SWITCH
 * TEAMS' 5 s repeat (`SWITCH_REPEAT_MS_READING`) binds a queue press and a cancel press alike in a lobby no match returned
 * to; after a return OT.R129 lays it aside as for any press.
 */
export const SWAP_QUEUE_REPEAT_RULED = 'the 5 s repeat binds queue and cancel presses alike' as const;

/**
 * WM.R21's two answers to the asker, carried in its existing `refused` field (the bridge's `tell(..., reason)`): `queued`
 * (its ask taken) and `unqueued` (its ask cancelled) -- successes in a refusal's field because a page without the feature
 * ends its SWITCH TEAMS wait only on a `refused` or a side move (ui `screens/gameLobbyCommands.ts` :1571, after a return), so both answers keep an
 * unmodified page's wait honest. A later wire revision may give them their own field.
 */
export const SWAP_QUEUE_ANSWERS = { queued: 'queued', unqueued: 'unqueued' } as const;

/**
 * SWITCH_CLOSED_AT_COUNTDOWN_READING: SWITCH TEAMS and READY from the countdown's start to the launch are closed, for
 * every seat. The lobby's `launch_10sec_anim` -- MP_EIGHTY_READY's answer, the countdown's start -- runs `ForceMPLaunch`
 * and then `DisableButton(Glswitchteams)`, `DisableButton(weaponselect)`, `DisableButton(PlayerReady)`; and `CountDown`,
 * run on every console as `mp_x_sec_clock` counts down, disables the same three once the clock is under 11 (it
 * stops `CycleReadyButton` and `ClientDAReadyButton`, which would enable READY again); nothing enables them before the
 * launch. So no seat readies, or takes its READY back, under the countdown: the host's "all ready launches at once"
 * (D:L165379-165384) is reached only by seats ready before it. Our pages run `CountDown` from the room's `gameLobby`
 * view (no page raises MP_EIGHTY_READY: `EIGHTY_READY_SERVER_ADAPTATION`), so an unmodified page's buttons close; the
 * room refuses both from a modified one (`countdown`). Neither `SwitchSides`
 * (`FUN_0027d100` D:L125818-125831: its 5 s repeat only) nor the host's move (`FUN_002c4290` D:L165518-165569: the side's
 * count under 8 only) nor `IsSwitchTeamsOK` (`FUN_002f8ce0` D:L197461-197476: the game's type, not 1, 2 or 4) tests the
 * countdown: the console's screen keeps it. Here the room is the host, so the room keeps
 * the screen's rule (an adaptation of where, not of what; `READY_GATE_SEATS_READING` keeps the host's READY gate the
 * same way): a switch during the countdown would re-seat the player with a fresh kit after the launch's stored record
 * (`STORED_LOADOUT_AT_LAUNCH_ADAPTATION`), and a side emptied by it calls the countdown off. A seat already READY has
 * its button disabled too (`CycleReadyButton`, minor state 2) -- the page's script.
 * [reading]
 */
export const SWITCH_CLOSED_AT_COUNTDOWN_READING = 'from the countdown start to the launch' as const;   // READY with it

/**
 * The host raises MP_EIGHTY_READY (S:0x3f2a40) when no countdown runs, not every player is ready, both sides have a
 * player, at least 80% of the players are ready and the game is no clan game (`FUN_002c40c0` D:L165503-165507); the
 * lobby's `launch_10sec_anim` answers it with `ForceMPLaunch` -- the countdown. [reading]
 */
export const EIGHTY_READY_FRACTION_READING = 0.8;

/**
 * Whether a game is a clan game for the 80% countdown's last test: the host's `FUN_002e99e0` answers the affiliation
 * its create stored (`FUN_002e9840` D:L188174-188200, `DAT_0044f780`), and its GenericField3 is that affiliation's
 * field (`FUN_002e99f0` D:L188255-188282): 0 for affiliation 0, `0xa0000000`..`0xd0000000` | the clan id for 1..4 --
 * never 0, so a game is a clan game exactly when its GenericField3 is not 0, as the list's CLAN column reads it
 * (`lobby.ts`, D:L184459-184464). [reading] The port keeps the creating host's answer across a handover; the original's
 * handed host decodes the GenericField3 it joined with by its top nibble (`FUN_002e9ab0` D:L188287-188307), so the one
 * value they differ on, `0xffffffff` (a clan affiliation with clan id -1, which `init_cg_screen` does not offer), would
 * there let the countdown run.
 */
export function isClanGame(genericField3: number): boolean {
  return genericField3 !== 0;
}

/** A game's clan option, CREATE GAME's CLAN OPTIONS (`CreateClanAffiliation`, research 163): 0 none, 1..4. */
export type ClanAffiliation = 0 | 1 | 2 | 3 | 4;

/**
 * CLAN-JOIN (research 308 §2.2): the affiliation a GenericField3 carries, as a joiner decodes the listed game's
 * (`FUN_002e9ab0` D:L188285-188307): the top nibble 0xA..0xD is 1..4, anything else 0. The server holds only the GF3, so
 * the host's own affiliation is read the same way (its create's `FUN_002e9840` stores it outright; the two differ only on
 * `0xffffffff`, as `isClanGame` says).
 */
export function clanAffiliation(genericField3: number): ClanAffiliation {
  const n = (genericField3 >>> 28) & 0xf;
  return n >= 0xa && n <= 0xd ? (n - 0x9) as ClanAffiliation : 0;
}

/** The game's clan id a GenericField3 carries: its low 28 bits (`FUN_002e9ab0` D:L188290, `DAT_0044f778`). */
export function gameClanId(genericField3: number): number {
  return genericField3 & 0x0fffffff;
}

/**
 * CLAN_SIDE_MEMBERSHIP_READING (research 308 §8): whether a joiner is "a member" of the game's clan -- the account's
 * standing clan (not disbanded) in the server's store when the seat is taken, equal to the GF3's clan id. The original's
 * joiner says it itself: its join request's mask 2, set when its GetMyClans copy `DAT_0044f59c` equals the game's clan id
 * (`FUN_0030d380` D:L209952-209955, `FUN_002e9820`); the two differ when a member's clan changed after his last
 * GetMyClans (a quit, a removal, a disband), as research 275's `CLAN_TAG_AT_SEAT_READING`. Settles: ONL-32's transcript of
 * a two-clan game joined by a member removed after his last GetMyClans. [reading]
 */
export const CLAN_SIDE_MEMBERSHIP_READING = 'the account\'s standing clan in the server\'s store when the seat is taken' as const;

/**
 * CLAN_CLOSED_WATCH_READING (research 308 §3.2): a non-member's WATCH of a members-only game is admitted by the room, as
 * the host admits it -- the host's clan block runs for a player's join only (`FUN_002bc620` D:L161256-161258) -- though
 * the page's `aux_join_game` refuses it first with #524 (`ClanGameClosed` before `JoinAsSpectator` is read), so an
 * unmodified page never sends it. Settles: ONL-32's transcript of a non-member's WATCH of a members-only game. [reading]
 */
export const CLAN_CLOSED_WATCH_READING = 'a watch is admitted by the room; the page refuses it with #524' as const;

/**
 * CLAN_SWAP_FLAG_PER_GAME_READING (CLAN-SWAP; research 309 §5.3): the host's swap flag `DAT_004412d8`, which "Alternate
 * teams" flips after each full game (`ClanGameSwapSides(FINISH)` -> `FUN_002bada0` -> `FUN_002c0040` D:L162973-162982),
 * held by the game (`PreMatch.swapped`): a new game starts unswapped. The console's flag has no direct reset between
 * games -- its writers are D:L162977 and D:L163465 only -- and a block clear of 0x4412d8 at a new game is not read.
 * Settles: a read of the game's init for a clear of 0x4412d8 (around `FUN_002c5450`, D:L163589-163593); ONL-32's
 * transcript of a new "Alternate teams" game by a host whose last game ended swapped. [reading]
 */
export const CLAN_SWAP_FLAG_PER_GAME_READING = 'a new game starts unswapped' as const;

/**
 * CLAN_SWAP_INDEX_READING (CLAN-SWAP; research 309 §4.3, R309.8): `ClanSwapSidesIndex`, each console's own count -- 0 at
 * its BRIEFING ROOM's start (`OnBriefingRoomstart`), +1 at each GAME COMPLETE (`dlgMultiplayerFinalReally.rdr`'s
 * `ExitOnStart`), 0 again only at the session master's `SwapClanSides` attempt (`dlgGameLobby.rdr`, which goes on to
 * `ClanGameSwapSides` only with the index at 1). The room keeps it per seat (0 at its entry, +1 at a full game's return,
 * the swapping host's back to 0) and takes the host's swap only at 1, so after a host migration the swap stops unless
 * the new host had finished exactly one game. Settles: ONL-32's transcript of a host migration in an "Alternate teams"
 * game, then two more games. [reading]
 */
export const CLAN_SWAP_INDEX_READING = 'the host seat\'s own count of games finished since its entry or its last swap attempt; swap at 1' as const;

/**
 * CLAN_SWAP_LOCK_PLACEHOLDER (CLAN-SWAP; research 309 §4.1): what `mp_locked_game` -- set by START and cleared at the end
 * of `SwapClanSides` -- does to a join in the swap's window. The host's join handler (`FUN_002bc620` D:L161149-161492)
 * reads no lock (the valve's readers are the game object's writers and the status writers `FUN_00303780`
 * D:L203997-204008, `FUN_00303f40` D:L204351-204362, which report the game with status 3 to the services; which report
 * carries it is not read). The room refuses no join: one in the window is admitted and placed under the flag as it stands
 * (`clanSide`'s `swapped`); no status 3 is reported (the page's `ForceMediusStatusReport` sends nothing, the server
 * reports the game itself). Settles: ONL-32's transcript of a join attempted during an alternate game's swap window; the
 * services' answer to a JoinGame on a status-3 game.
 */
export const CLAN_SWAP_LOCK_PLACEHOLDER = 'no join refused: a join in the window admitted and placed under the flag as it stands; no lock reported' as const;

/**
 * CLAN_SWITCH_CLOSED_READING (research 308 §4.3): SWITCH TEAMS refused by the room in a game of affiliation 1, 2 or 4.
 * The GAME LOBBY's script enables the button only while `IsSwitchTeamsOK` (`FUN_002f8ce0` D:L197459-197476) answers 1 --
 * 0 for those three -- and the console host's move (`FUN_002c4290` D:L165516-165570) has no clan test: it trusts the
 * screen. Here the room is the host, so the room keeps the screen's rule, as
 * `SWITCH_CLOSED_AT_COUNTDOWN_READING` keeps the countdown's -- an adaptation of where the rule is kept, not of the rule.
 * [reading]
 */
export const CLAN_SWITCH_CLOSED_READING = 'refused for affiliations 1, 2 and 4' as const;

/** `FUN_002f8ce0` (D:L197459-197476): SWITCH TEAMS allowed -- 0 for affiliations 1, 2 and 4, else 1. */
export function switchTeamsOk(affiliation: number): boolean {
  return affiliation !== 1 && affiliation !== 2 && affiliation !== 4;
}

/**
 * A joiner's seat under the clan rule: the side the host forces (`side`), none (`null`, the balance of research 91 §7), or
 * the join refused -- `'closed'`, the Game Signal's side 4 reason 4, "Closed clan game" (D:L161260-161284; the joiner's
 * text S:0x3f24f0, `FUN_002b9150` D:L159208-159209).
 */
export type ClanSeat = { side: Side | null } | { refused: 'closed' };

/**
 * CLAN-JOIN (research 308 §4.2): the host's side rule for a joiner (`FUN_002bc620` D:L161256-161300). Only for a
 * player's join (a watch: no rule, `CLAN_CLOSED_WATCH_READING`) into a game with a clan id (`FUN_002e9b30`: the GF3's
 * low 28 bits non-zero). "A member" when the account's standing clan equals the game's (`CLAN_SIDE_MEMBERSHIP_READING`;
 * null, in no clan: an outsider). Affiliation 1: members TERRORISTS, outsiders SEALS (D:L161297-161300); 2: members
 * SEALS, outsiders TERRORISTS (D:L161293-161296); 3: members the balance, outsiders refused (D:L161260-161284, the
 * reason at D:L161274); 4: members SEALS, outsiders TERRORISTS while the swap flag is 0, the reverse once it is set
 * (D:L161286-161292; CLAN-SWAP, `swapped`: the game's flag, `PreMatch.swapped`). A forced side that is full refuses the
 * join "Too many players" (reason 3, D:L161357-161388, the reason at D:L161378): the room's (`Lobby.join`'s forced side,
 * `TOO_MANY_PLAYERS`).
 */
export function clanSide(genericField3: number, accountClanId: number | null, watch: boolean, swapped = false): ClanSeat {
  const clan = gameClanId(genericField3);
  if (watch || clan === 0) return { side: null };
  const member = accountClanId !== null && accountClanId === clan;
  switch (clanAffiliation(genericField3)) {
    case 1: return { side: member ? 'terrorist' : 'seal' };
    case 2: return { side: member ? 'seal' : 'terrorist' };
    case 3: return member ? { side: null } : { refused: 'closed' };
    case 4: return { side: member !== swapped ? 'seal' : 'terrorist' };   // DAT_004412d8 inverts the member's side
    default: return { side: null };
  }
}

/**
 * The host's own side (`FUN_002c5450` D:L166240-166258): TERRORISTS in a game with a clan id and affiliation 1, else
 * SEALS -- the members' side of `clanSide`, the host holding the game's clan (its create copied its own clan id).
 */
export function hostClanSide(genericField3: number): Side {
  return gameClanId(genericField3) !== 0 && clanAffiliation(genericField3) === 1 ? 'terrorist' : 'seal';
}

/**
 * The launch countdown, seconds: `ForceMPLaunch` sets the deadline to now + `mp_x_sec_clock` x 1000 ms (`FUN_002a6b90`
 * D:L149005-149009); the valve is set to 11 by the lobby's scripts (web research 95 §4.1, research 91 §18.1:
 * `MPZANIM.ZAR` `return_to_gamelobby`), and `CountDown` shows "GAME STARTS IN" n "SECONDS" (UIMnLOC 354-355). At its
 * end the host launches (`FUN_0027cbf0` D:L125783-125785). Not the owner's 10 s of the dedicated rooms
 * (`OWNER_LAUNCH_COUNTDOWN_S`), which a game's room does not run (OC-5, HUMAN_TASKS H88). [reading]
 */
export const LAUNCH_COUNTDOWN_S_READING = 11;

/**
 * `ForceMPLaunch` pressed while its countdown runs calls it off -- only while more than 5 s are left (`FUN_0027d070`
 * D:L125806-125810). [reading] LOBBY-START (research 159 §10.1 item 5): as far as read, a branch retail never reaches --
 * the shipped dialog's one `ForceMPLaunch` is `launch_10sec_anim`'s (P:L7643), run on an event raised only with no
 * countdown (D:L165503); "as far as read" because two raises before the animation runs (its frame is not read) would
 * make the second call a cancel. Kept, unchanged in value and use, for the server's host launch (`HOST_LAUNCH_READING`).
 */
export const FORCE_CANCEL_MARGIN_MS_READING = 5_000;

/**
 * Whose seats the ready count takes: the slot records not flagged 0x10000 (`FUN_002c40c0` D:L165461-165490), read as
 * the players -- a watcher has no READY row in the lobby's columns (`dlgGameLobby`'s SPECTATORS list has no dot
 * column) -- so the watchers are never waited for. [reading]
 */
export const READY_SEATS_READING = 'players only' as const;

/**
 * The host's "Launch all players, ready or not" (UIMnLOC 359; `OnSMlaunchstart`): see research 159 section 10: the
 * retail dialog has no such control (three buttons; text 359 is the body of an animation no binding runs); kept pending
 * the owner's word. Taken as the one launch command the set binds, `ForceMPLaunch` -- the countdown -- for the
 * host only, after its READY gate (`Session_master_migration` calls `Watch45SecClock`). [reading]
 */
export const HOST_LAUNCH_READING = 'the forced countdown, the host only, after its gate' as const;

/**
 * A side emptied while the countdown runs: the original clears `mp_team_unbalance` for as long as it runs
 * (D:L165348-165352) and launches at its end; the match room, whose classic round abandons a side left empty, calls
 * the countdown off instead, as its own waiting room does (`Room.callOffCountdown`). [placeholder] LOBBY-START (research
 * 159 section 10): the reading is read, built and reviewed on `agent/lobby-start` and held (LATER 998) until the room
 * can play a side empty.
 */
export const COUNTDOWN_EMPTIED_SIDE_PLACEHOLDER = 'called off' as const;

/**
 * FF-5 (product track, a server adaptation: the original has no server-owned lobby; plan
 * 2026-10-27-ff-respawn-247-lobby.md FF.R9): the range of an FF lobby's CPU READY delays -- each CPU seat starts not ready at
 * the lobby's reopening (and at its seeding) and readies after its own uniform random delay in [0, this] ms, FF.R1's
 * "random speeds over a 10s range". The port's own value (the original has no CPU players online); only a PreMatch made
 * with `FfCpuReadiness` (a game whose placement record carries `ffLobby`) draws it.
 */
export const FF_CPU_READY_SPREAD_MS_ADAPTATION = 10_000;

/**
 * FF-5 (product track, a server adaptation: the original has no server-owned lobby; plan
 * 2026-10-27-ff-respawn-247-lobby.md FF.R9): a CPU's READY under the launch countdown. SWITCH_CLOSED_AT_COUNTDOWN_READING closes READY for
 * every seat from the countdown's start -- the pages' buttons (`DisableButton(PlayerReady)`), which the room keeps for a
 * page. A CPU has no page: its READY is the server's (this adaptation's), so a CPU whose delay ends under the countdown
 * readies, and the host's own rule takes it -- every player ready launches at once, countdown or not (`FUN_002c3cf0`
 * D:L165379-165384). So a bots-only FF lobby launches at its last CPU's READY (FF.R9.3), and a lobby with an idle human
 * launches at the countdown's end. A human's READY under the countdown is refused as before.
 */
export const FF_CPU_READY_UNDER_COUNTDOWN_ADAPTATION = 'a CPU readies under the countdown; every seat ready launches at once' as const;

/**
 * FF-5 (product track, a server adaptation: the original has no server-owned lobby; plan
 * 2026-10-27-ff-respawn-247-lobby.md FF.R9): the FF lobby's CPU readiness -- given only to the PreMatch of a flagged game.
 * `random`, in [0, 1): the injected source each CPU's delay is drawn from (the game's `ffCpuReadyRandom`, `Math.random`
 * unless a test seeds it).
 */
export interface FfCpuReadiness { random: () => number }

export type Side = 'seal' | 'terrorist';

/** One seat as the lobby's columns draw it (SPECTATORS, SEALS, TERRORISTS; the ready dot; the host's star). */
export interface PreMatchSeatView {
  accountId: number; name: string;
  /** The side; null for a watcher (the SPECTATORS column). */
  team: Side | null;
  ready: boolean; host: boolean;
  /** Whole seconds until this seat's READY is available (0: now). */
  readyIn: number;
  /** Authored multiplayer-bot extension (FBA.R3): this entry is not an account. */
  bot?: true;
  /** WM.R21 (`SWAP_QUEUE_OWNER`): this seat has a SWITCH TEAMS ask queued; absent otherwise. */
  queued?: true;
}

export interface PreMatchBotSeat { id: number; name: string; team: Side }

export interface PreMatchView {
  seats: PreMatchSeatView[];
  /** Whole seconds left of the launch countdown ("GAME STARTS IN n SECONDS"), or null when none runs. */
  countdown: number | null;
  launched: boolean;
  /**
   * LOBBY-READY-DELAY (OT.R129, `LOBBY_AFTER_MATCH_FREE_OWNER`): a match came back to this lobby and it has not launched
   * since (`returnedFromMatch`), so a page entering it fresh lays the first entry's waits aside; absent otherwise.
   */
  returned?: true;
  /**
   * RESPAWN-LONE-START (`RESPAWN_LONE_START_ADAPTATION`, the owner's departure): this game's played rules are respawn, so
   * one seat launches it; the page lets its "both teams" valve go. Absent otherwise.
   */
  loneStart?: true;
}

/** What the bridge does next: launch now, start the room's countdown, or call it off. */
export type PreMatchAction = { kind: 'launch' } | { kind: 'countdown'; seconds: number } | { kind: 'cancel' } | null;

export type PreMatchRefusal = 'gate' | 'repeat' | 'spectator' | 'launched' | 'host' | 'sides' | 'seat' | 'countdown' | 'clan' | 'swap'
  | typeof SWAP_QUEUE_ANSWERS[keyof typeof SWAP_QUEUE_ANSWERS];   // WM.R21: the asker's `queued` / `unqueued`
export interface PreMatchAnswer { ok: boolean; reason?: PreMatchRefusal; action: PreMatchAction }

/**
 * `entered` and `gateMs`: the seat's READY gate runs from its entry (or the lobby's reopening) for `gateMs`. `swapIndex`:
 * its `ClanSwapSidesIndex` (CLAN_SWAP_INDEX_READING). `away`: `PreMatch.setAway`.
 */
interface Seat { accountId: number; name: string; team: Side | null; ready: boolean; entered: number; gateMs: number; nextReady: number; nextSwitch: number; swapIndex: number; away: boolean; /** No connection behind it, only its hold (`PreMatch.hold`). */ held?: boolean }

/**
 * HELD_SIDE_STARTS_NOTHING_ADAPTATION (product track, OURS, beside the original's rule: `FUN_002c3cf0`, whose seats are never
 * held): no match starts while a side has nobody but held seats -- START is refused, a countdown that runs out is called
 * off, everybody READY launches nothing until somebody of that side is back (`back`). Nobody would stand there, and the match would end as abandoned for the others.
 */
export const HELD_SIDE_STARTS_NOTHING_ADAPTATION = true;

export class PreMatch {
  private readonly seats = new Map<number, Seat>();
  private bots: readonly PreMatchBotSeat[] = [];
  /** The countdown's deadline (ms), or null. */
  private deadline: number | null = null;
  /**
   * FF-5 (product track, a server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R9): each CPU's READY and the time it readies, by its id (its name with it, so a
   * reused id is a new CPU). Empty, and never read, without `ff`.
   */
  private readonly cpuReady = new Map<number, { name: string; ready: boolean; at: number }>();
  launched = false;
  /** CLAN-SWAP: the game's swap flag (`DAT_004412d8`), unswapped at the game's start (CLAN_SWAP_FLAG_PER_GAME_READING). */
  private swappedNow = false;
  /** OT.R129 (`LOBBY_AFTER_MATCH_FREE_OWNER`): a match came back to this lobby and it has not launched since. */
  private returnedFromMatch = false;
  /**
   * OT.R129's guard (`LOBBY_AFTER_MATCH_FREE_OWNER`): the host at a full game's return in an "Alternate teams" game whose
   * swap is due (its swap index 1, `CLAN_SWAP_INDEX_READING`) and not yet asked -- no launch while it stands; null for none.
   * Let go by the host's ask (`askSwap` let through), its leave (`unseat`), a new host (`setHost`), an abandon
   * (`matchAbandoned`) or the launch -- and it lapses at `swapDueUntil`, the room's step re-deciding then (`swapLapse`).
   */
  private swapDueHost: number | null = null;
  /**
   * OT.R129's guard bounded (the WM-2 review's item 3): it lapses `READY_GATE_AFTER_MATCH_MS_READING` after the return --
   * the original's own wait there -- so a host whose page never asks (its socket down at FINISH) costs no more than the
   * original's 45 s before the game can launch unswapped, as it could before OT.R129.
   */
  private swapDueUntil = -Infinity;
  /**
   * LOBBY-READY-DELAY (OT.R129, `LOBBY_AFTER_MATCH_FREE_OWNER`): the map rotation's gap holds every launch -- no decision
   * (a READY, a switch, a join or leave, the bots' list, the CPUs, the swap hold's lapse) launches or starts the countdown
   * while it stands (`decide`). Set by the room's owner at the rotation's start (`holdLaunch`); let go by it once the new
   * room is in place and every pending player is back or no longer waited for (`setAway`; `releaseLaunch`, deciding once),
   * or at the launch.
   */
  private launchHeldNow = false;
  /** WM.R21 (`SWAP_QUEUE_OWNER`): the queued SWITCH TEAMS asks, oldest first, by account. Empty, and never filled, without `swapQueue`. */
  private readonly asks: number[] = [];

  /**
   * `clanGame`: the game's create was a clan game (`isClanGame`), so no 80% countdown (`FUN_002c40c0` D:L165505).
   * `affiliation`: its clan option (`clanAffiliation`), so SWITCH TEAMS closed in 1, 2 and 4 (`CLAN_SWITCH_CLOSED_READING`).
   * `ff`: FF-5 (product track, a server adaptation; plan 2026-10-27-ff-respawn-247-lobby.md FF.R9) -- an FF lobby's CPU
   * readiness (`FfCpuReadiness`); null, the default, for every other game, whose CPUs are ready and uncounted as before.
   * `swapQueue`: WM.R21's team swap queue (`SWAP_QUEUE_OWNER`, a departure on the owner's word); false, the default, keeps
   * the original's switch (the Forge's lobby).
   * `respawn`: RESPAWN-LONE-START (`RESPAWN_LONE_START_ADAPTATION`, the owner's departure) -- whether the game's played
   * rules are respawn now (the game's room's `rules`, `playedRules` applied), read at each decision; the default, never,
   * keeps the original's both-sides rule (the Forge's lobby, the FF lobby, every classic game). `loneStart`: the constant,
   * a parameter only so a test can hold the original's rule with it off.
   */
  constructor(public hostAccountId: number, private readonly clanGame = false, private readonly affiliation: ClanAffiliation = 0,
    private readonly ff: FfCpuReadiness | null = null, readonly swapQueue = false,
    private readonly respawn: () => boolean = () => false, private readonly loneStart: boolean = RESPAWN_LONE_START_ADAPTATION) {}

  /** WM.R21: whether the account's seat has a SWITCH TEAMS ask queued. */
  swapAsked(accountId: number): boolean {
    return this.asks.includes(accountId);
  }

  /**
   * WM.R21: the seat's ask queued at the back. False -- nothing queued -- with the queue off, a seat unknown or a watcher's,
   * a READY seat (`SWAP_QUEUE_READY_RULED`), a clan game whose switch is closed (`CLAN_SWITCH_CLOSED_READING`: rule 8),
   * once launched, or an ask already queued.
   */
  queueSwap(accountId: number): boolean {
    const s = this.seats.get(accountId);
    if (!this.swapQueue || !s || s.team === null || s.ready || this.launched || !switchTeamsOk(this.affiliation) || this.asks.includes(accountId)) return false;
    this.asks.push(accountId);
    return true;
  }

  /** WM.R21: the seat's ask cancelled; false when it had none. */
  unqueueSwap(accountId: number): boolean {
    const at = this.asks.indexOf(accountId);
    if (at < 0) return false;
    this.asks.splice(at, 1);
    return true;
  }

  /** WM.R21: the queued asks, oldest first, each with the side its seat is on now. */
  swapAsks(): { accountId: number; team: Side }[] {
    const out: { accountId: number; team: Side }[] = [];
    for (const accountId of this.asks) {
      const team = this.seats.get(accountId)?.team;
      if (team) out.push({ accountId, team });
    }
    return out;
  }

  /** WM.R21: whether the queue may move seats now -- on, not launched, no countdown (`SWAP_QUEUE_COUNTDOWN_RULED`). */
  swapQueueRunnable(): boolean {
    return this.swapQueue && !this.launched && this.deadline === null;
  }

  /** Whether the game's create was a clan game (`isClanGame`): read by `RoomBots.for`'s BTL.R9 gate (H317 to confirm). */
  get clan(): boolean {
    return this.clanGame;
  }

  /**
   * SVC-07b: the host's role handed on before the launch (the bridge's, from the room service's `host` event): the star
   * and the host's launch (`forceLaunch`) are the new host's; its READY gate is its own seat's, as before.
   */
  setHost(accountId: number): void {
    this.hostAccountId = accountId;
    if (this.swapDueHost !== accountId) this.swapDueHost = null;     // OT.R129's guard: the new host's page asks no swap
  }

  /** OT.R129 (`LOBBY_AFTER_MATCH_FREE_OWNER`): a match came back to this lobby and it has not launched since. */
  get afterMatch(): boolean {
    return this.returnedFromMatch;
  }

  /** LOBBY-READY-DELAY (OT.R129): whether the rotation's gap holds the launch (`holdLaunch`). */
  get launchHeld(): boolean {
    return this.launchHeldNow;
  }

  /**
   * LOBBY-READY-DELAY (the review's F1): whether the launch countdown runs (its deadline set, not yet launched) -- with
   * `launched`, what keeps a map rotation from starting or swapping the room under it (central `bridge.ts`, `game.ts`).
   */
  get countingDown(): boolean {
    return this.deadline !== null && !this.launched;
  }

  /**
   * LOBBY-READY-DELAY (OT.R129, `LOBBY_AFTER_MATCH_FREE_OWNER`): the map rotation's gap begins -- no decision launches or
   * starts the countdown until `releaseLaunch` (the bridge's and the placed host's `rotate`).
   */
  holdLaunch(): void {
    this.launchHeldNow = true;
  }

  /**
   * LOBBY-READY-DELAY (OT.R129): the rotation's gap over -- the new room in place and every pending player back, or the
   * next map's load failed (the lobby kept on its room, as before) -- the hold let go and the host's decision taken once,
   * as after a seat's change (`seatChanged`): the launch every player READY makes, else the 80% countdown. Null where no
   * hold stood, or once launched.
   */
  releaseLaunch(now: number): PreMatchAction {
    if (!this.launchHeldNow) return null;
    this.launchHeldNow = false;
    return this.seatChanged(now);
  }

  /** A seat enters the lobby (its socket's hello): not ready, its READY gate from now, its swap index 0 (its BRIEFING ROOM's). */
  seat(accountId: number, name: string, team: Side | null, now: number): void {
    this.seats.set(accountId, { accountId, name, team, ready: false, entered: now, gateMs: READY_GATE_MS_READING, nextReady: -Infinity, nextSwitch: -Infinity, swapIndex: 0, away: false });
  }

  /**
   * FBA.R3-R4: CPU places are ready, but never count towards the humans' READY percentage. BOTS-LAND (the area (b)
   * re-read's finding 3, ruled a defect by the merge controller): a CPU taking or leaving a seat starts no 80% countdown
   * -- so the bot list decides with no clock, `decide(null)`: a launch when every human is READY and both sides are
   * seated, never a countdown. (A human's join, leave and switch decide with the clock since LOBBY-REDECIDE, research 159
   * §9: `unseat`, `seatChanged`; the CPUs are not the original's and keep this rule.) `now` is read by the FF lobby (`ff`: a CPU new to the list draws its
   * READY delay from it, FF-5) and for OT.R129's swap hold's lapse only (`lapseSwap`, the WM-2 re-review's S1).
   */
  setBots(bots: readonly PreMatchBotSeat[], now: number): PreMatchAction {
    this.bots = bots.map((b) => ({ ...b }));
    if (this.ff) this.trackCpus(this.ff, now);
    this.lapseSwap(now);                                                // OT.R129's guard: its lapse read on the list's clock (S1)
    return this.launched ? null : this.decide(null);
  }

  /**
   * FF-5 (product track, a server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R9): the CPU list's READY states kept -- a CPU still listed keeps its own; one
   * new to the list (the seeding's, a refill's) starts not ready, its delay drawn now (`FF_CPU_READY_SPREAD_MS_ADAPTATION`);
   * one gone is forgotten.
   */
  private trackCpus(ff: FfCpuReadiness, now: number): void {
    const listed = new Set(this.bots.map((b) => b.id));
    for (const id of [...this.cpuReady.keys()]) if (!listed.has(id)) this.cpuReady.delete(id);
    for (const b of this.bots) {
      const s = this.cpuReady.get(b.id);
      if (!s || s.name !== b.name) this.cpuReady.set(b.id, { name: b.name, ready: false, at: now + ff.random() * FF_CPU_READY_SPREAD_MS_ADAPTATION });
    }
  }

  /**
   * FF-5 (product track, a server adaptation: the original has no server-owned lobby; plan
   * 2026-10-27-ff-respawn-247-lobby.md FF.R9): the CPUs whose delay has run out by `now` ready, in their order, the host's
   * decision taken after each (FF_CPU_READY_UNDER_COUNTDOWN_ADAPTATION: a CPU's READY is not closed by the countdown).
   * `ok`: a CPU readied (the pages to be told); `action`: the launch, else the countdown it started. Nothing without `ff`,
   * or once launched. Called by the game on its own clock (each room step).
   */
  readyCpus(now: number): PreMatchAnswer {
    if (!this.ff || this.launched) return { ok: false, action: null };
    const due = [...this.cpuReady.values()].filter((s) => !s.ready && s.at <= now).sort((a, b) => a.at - b.at);
    let action: PreMatchAction = null;
    for (const s of due) {
      s.ready = true;
      const decided = this.decide(now);
      if (decided?.kind === 'launch') return { ok: true, action: decided };
      action = decided ?? action;
    }
    return { ok: due.length > 0, action };
  }

  /** CLAN-SWAP: the game's swap flag (`DAT_004412d8`), which affiliation 4's placement reads (`clanSide`'s `swapped`). */
  get swapped(): boolean {
    return this.swappedNow;
  }

  /** Whether the account holds a seat here. */
  has(accountId: number): boolean {
    return this.seats.has(accountId);
  }

  /** Whether the account's seat is a player's (on a side), not a watcher's. */
  isPlayer(accountId: number): boolean {
    const s = this.seats.get(accountId);
    return !!s && s.team !== null;
  }

  /**
   * A seat leaves; a countdown left with a side empty is called off first (COUNTDOWN_EMPTIED_SIDE_PLACEHOLDER). Then the
   * host's decision -- LOBBY-REDECIDE (research 159 §9): the seat FREED callback `FUN_002c5750` runs `FUN_002c3cf0`
   * (D:L166316-166332), the same 80% test as a READY press, so with `now` a leave can start the countdown (6 of 8 ready,
   * a not-ready seat gone: 6 of 7). `now` null decides as before, the launch only (the forge lobby's leave, unchanged).
   */
  unseat(accountId: number, now: number | null = null): PreMatchAction {
    this.seats.delete(accountId);
    this.unqueueSwap(accountId);                                      // WM.R21: a seat that leaves takes its ask
    if (this.swapDueHost === accountId) this.swapDueHost = null;     // OT.R129's guard: no swap will come from it
    if (this.deadline !== null && !this.launched && !this.sidesSeated()) {
      this.deadline = null;
      return { kind: 'cancel' };
    }
    return this.launched ? null : this.decide(now);
  }

  /**
   * LOBBY-REDECIDE (research 159 §9): the host's decision after a seat's change is in place -- a JOIN (`seat`; the create
   * callback `FUN_002c5830` ends in `FUN_002c5360`, D:L166409) or an accepted SWITCH TEAMS once the room has given the
   * side (`setTeam`; the slot CHANGED callback `FUN_002c57d0` -> `FUN_002c5360` D:L166341, a remote's side arriving so,
   * `FUN_002baf30` D:L160361-160363) -- each `FUN_002c3cf0` (D:L166197) with the same 80% test as a READY press. Never
   * the bots' list (`setBots` decides with no clock, BOTS-LAND). Nothing once launched.
   */
  seatChanged(now: number): PreMatchAction {
    return this.launched ? null : this.decide(now);
  }

  /**
   * A player still on the way back after a map change whom the launch waits for no longer (`WaitingLine.launchWaitsOver`; an
   * adaptation): the seat and its side kept, but neither a player to be READY nor one on a side for the launch, until the
   * page is back in it (`setTeam`). Nothing is decided here (`releaseLaunch`).
   */
  setAway(accountId: number): void {
    const s = this.seats.get(accountId);
    if (s) s.away = true;
  }

  /** Whether the launch goes without this player (`setAway`). */
  isAway(accountId: number): boolean {
    return this.seats.get(accountId)?.away === true;
  }

  /** The seat's connection is gone and the seat held for its player (HELD_SIDE_STARTS_NOTHING_ADAPTATION). Its end is `unseat`. */
  hold(accountId: number): void {
    const s = this.seats.get(accountId);
    if (s) s.held = true;
  }

  /** Its player back on it: decided again, for a start may have waited for that. Null for a seat that wasn't held. */
  back(accountId: number, now: number): PreMatchAction {
    const s = this.seats.get(accountId);
    if (!s?.held) return null;
    s.held = false;
    return this.seatChanged(now);
  }

  /** The side the room gave the seat (a SWITCH TEAMS); its READY is kept (`FUN_002c4290` D:L165538-165568). Its page is there: away no more. */
  setTeam(accountId: number, team: Side | null): void {
    const s = this.seats.get(accountId);
    if (!s) return;
    // WM.R21: the ask ends only when the side changes -- its switch made, or a watcher now; a call that re-states the side
    // (the bots' reconcile's `syncHumans`, a same-account takeover keeping its seat) keeps it (the WM-51 review's finding 1)
    if (s.team !== team) this.unqueueSwap(accountId);
    s.team = team;
    s.away = false;
  }

  /** READY pressed: the gate, the repeat, then the toggle (`FUN_002c3fc0` D:L165402-165406); the launch it makes. */
  ready(accountId: number, now: number): PreMatchAnswer {
    const s = this.seats.get(accountId);
    const no = (reason: PreMatchRefusal): PreMatchAnswer => ({ ok: false, reason, action: null });
    if (!s) return no('seat');
    if (this.launched) return no('launched');
    if (s.team === null) return no('spectator');
    if (this.deadline !== null) return no('countdown');                 // SWITCH_CLOSED_AT_COUNTDOWN_READING: READY closed too
    // READY_GATE_SEATS_READING and READY_REPEAT_MS_READING, laid aside after a return by OT.R129 (LOBBY_AFTER_MATCH_FREE_OWNER)
    if (!this.returnedFromMatch && accountId === this.hostAccountId && now < s.entered + s.gateMs) return no('gate');
    if (!this.returnedFromMatch && now < s.nextReady) return no('repeat');
    s.nextReady = now + READY_REPEAT_MS_READING;
    s.ready = !s.ready;
    if (s.ready) this.unqueueSwap(accountId);                         // WM.R21 rule 3: READY ends a queued swap
    return { ok: true, action: this.decide(now) };
  }

  /**
   * SWITCH TEAMS asked: refused or let through; the side itself is the room's to give (`setTeam` after, then
   * `seatChanged`: LOBBY-REDECIDE). A refusal decides nothing.
   */
  switchTeams(accountId: number, now: number): PreMatchAnswer {
    const s = this.seats.get(accountId);
    const no = (reason: PreMatchRefusal): PreMatchAnswer => ({ ok: false, reason, action: null });
    if (!s) return no('seat');
    if (this.launched) return no('launched');
    if (s.team === null) return no('spectator');
    if (this.deadline !== null) return no('countdown');                 // SWITCH_CLOSED_AT_COUNTDOWN_READING
    if (!switchTeamsOk(this.affiliation)) return no('clan');            // CLAN_SWITCH_CLOSED_READING (FUN_002f8ce0)
    if (!this.returnedFromMatch && now < s.nextSwitch) return no('repeat');   // SWITCH_REPEAT_MS_READING; OT.R129 after a return
    s.nextSwitch = now + SWITCH_REPEAT_MS_READING;
    return { ok: true, action: null };
  }

  /**
   * The host's launch (HOST_LAUNCH_READING): the countdown, or -- pressed again with more than 5 s left -- its end. After a
   * return no gate (OT.R129, `LOBBY_AFTER_MATCH_FREE_OWNER`), but none while an "Alternate teams" swap is due (`swap`).
   */
  forceLaunch(accountId: number, now: number): PreMatchAnswer {
    const s = this.seats.get(accountId);
    const no = (reason: PreMatchRefusal): PreMatchAnswer => ({ ok: false, reason, action: null });
    if (this.launched) return no('launched');
    if (accountId !== this.hostAccountId || !s) return no('host');
    if (!this.returnedFromMatch && now < s.entered + s.gateMs) return no('gate');
    if (this.swapHeld(now)) return no('swap');                          // OT.R129's guard
    if (this.deadline !== null) {
      if (now < this.deadline - FORCE_CANCEL_MARGIN_MS_READING) {
        this.deadline = null;
        return { ok: true, action: { kind: 'cancel' } };
      }
      return { ok: true, action: null };
    }
    if (!this.sidesSeated(HELD_SIDE_STARTS_NOTHING_ADAPTATION)) return no('sides');
    return { ok: true, action: this.startCountdown(now) };
  }

  /**
   * The countdown is at its end: whether it launches. Called off, false, while a side has nobody but held seats
   * (HELD_SIDE_STARTS_NOTHING_ADAPTATION); not at the moment of the loss, for a line that only blinked is back by then.
   */
  countdownOver(): boolean {
    if (this.deadline === null || this.launched || this.sidesSeated(HELD_SIDE_STARTS_NOTHING_ADAPTATION)) return true;
    this.deadline = null;
    return false;
  }

  /**
   * Back to the game lobby -- not launched, no countdown, every seat not ready (`return_to_gamelobby`'s
   * `player_ready_count` 0, P:L14644-14649), the sides kept, each seat's READY gate from now for `gateMs`: the match
   * abandoned with enough players left to go on (`ABANDONED_TO_LOBBY_PLACEHOLDER`, `bridge.ts`), the first entry's 30 s;
   * ONL-20b, a full game's end (the room's `onMatchReturn`), `READY_GATE_AFTER_MATCH_MS_READING`. A reopen alone is no return
   * (OT.R129 is `matchReturned`'s and `matchAbandoned`'s): the Forge's abandon calls `matchAbandoned` too (H460).
   */
  reopen(now: number, gateMs: number = READY_GATE_MS_READING): void {
    this.launched = false;
    this.deadline = null;
    this.asks.length = 0;                                             // WM.R21: a reopened lobby holds no ask
    for (const s of this.seats.values()) { s.ready = false; s.entered = now; s.gateMs = gateMs; s.nextReady = -Infinity; }
    // FF-5 (FF.R9.2): the FF lobby's CPUs not ready either, each with a fresh delay from the reopening
    if (this.ff) for (const s of this.cpuReady.values()) { s.ready = false; s.at = now + this.ff.random() * FF_CPU_READY_SPREAD_MS_ADAPTATION; }
  }

  /**
   * ONL-20b, a full game's end (the room's `onMatchReturn`): the lobby reopened with the host's 45 s gate
   * (`READY_GATE_AFTER_MATCH_MS_READING`, the original's; laid aside by OT.R129 until the next launch,
   * `LOBBY_AFTER_MATCH_FREE_OWNER`), and -- CLAN-SWAP -- every seat's swap index + 1, as GAME COMPLETE's
   * `ExitOnStart` adds 1 to `ClanSwapSidesIndex` on every console (research 309 §2.1; CLAN_SWAP_INDEX_READING).
   */
  matchReturned(now: number): void {
    this.reopen(now, READY_GATE_AFTER_MATCH_MS_READING);
    for (const s of this.seats.values()) s.swapIndex++;
    // OT.R129 (LOBBY_AFTER_MATCH_FREE_OWNER): the gate kept above as the reading, laid aside until the next launch; and
    // the guard -- an "Alternate teams" host whose swap is now due (index 1) holds the launch until it asks
    this.returnedFromMatch = true;
    const host = this.seats.get(this.hostAccountId);
    this.swapDueHost = this.affiliation === 4 && host?.swapIndex === 1 ? host.accountId : null;
    this.swapDueUntil = now + READY_GATE_AFTER_MATCH_MS_READING;
  }

  /**
   * The match abandoned with enough players left to go on (`ABANDONED_TO_LOBBY_PLACEHOLDER`, the bridge's `onAbandon`): the
   * lobby reopened as `reopen` does, the first entry's 30 s kept as the reading, no swap index added (no GAME COMPLETE) --
   * and, the same game back in its lobby, OT.R129's (`LOBBY_AFTER_MATCH_FREE_OWNER`): no gate, no repeat until the next launch.
   */
  matchAbandoned(now: number): void {
    this.reopen(now);
    this.returnedFromMatch = true;
    this.swapDueHost = null;
  }

  /**
   * CLAN-SWAP (research 309 §4, §7.2 item 3): the host's swap request -- its page's `ClanGameSwapSides(FINISH)`, which
   * `SwapClanSides` reaches only on the session master with `ClanSwapSidesIndex` 1 and START answered 1 -- asked, nothing
   * changed (`swapSides` makes it). Refused from a seat not held, once launched, from any seat but the host's (the room is the host, as `CLAN_SWITCH_CLOSED_READING` keeps SWITCH TEAMS'), outside affiliation 4
   * (START's `FUN_002e99e0` test, `FUN_0027d540` D:L125973-125988), under the launch countdown (the sides are fixed with
   * the stored kits from its start, as `SWITCH_CLOSED_AT_COUNTDOWN_READING` keeps the switch), and unless the host's swap
   * index is 1 (`CLAN_SWAP_INDEX_READING`: the lobby a match returned to, once per return).
   */
  askSwap(accountId: number): PreMatchAnswer {
    const s = this.seats.get(accountId);
    const no = (reason: PreMatchRefusal): PreMatchAnswer => ({ ok: false, reason, action: null });
    if (!s) return no('seat');
    if (this.launched) return no('launched');
    if (accountId !== this.hostAccountId) return no('host');
    if (this.affiliation !== 4) return no('clan');
    if (this.deadline !== null) return no('countdown');
    if (s.swapIndex !== 1) return no('swap');
    // OT.R129's guard let go at the ask: the page sends FINISH once a return, so a swap the room then refuses never comes
    if (this.swapDueHost === accountId) this.swapDueHost = null;
    return { ok: true, action: null };
  }

  /**
   * CLAN-SWAP: the swap `askSwap` let through (`FUN_002c0040` D:L162973-162982 on the host): the flag flipped and every
   * player's side with it -- the team words and slots stay and what flips is which word is the SEALs'
   * (`FUN_002c3330` D:L164814-), so every seated player changes side and a watcher stays (`team` null) -- and the
   * asking host's swap index back to 0 (`SwapClanSides`' reset). Each seat keeps its READY state and its gate. OT.R129's
   * guard: after a return the seats may be READY before the swap (`LOBBY_AFTER_MATCH_FREE_OWNER`), so the host's decision
   * is taken once the swap is made -- every player ready launches (a clan game: no 80% countdown); null once launched.
   */
  swapSides(accountId: number): PreMatchAction {
    this.swappedNow = !this.swappedNow;
    for (const s of this.seats.values()) if (s.team !== null) s.team = s.team === 'seal' ? 'terrorist' : 'seal';
    const host = this.seats.get(accountId);
    if (host) host.swapIndex = 0;
    return this.launched ? null : this.decide(null);
  }

  /**
   * OT.R129's guard at its lapse (the WM-2 re-review's S1): called by the game on its own clock (each room step, game.ts and
   * bridge.ts `beforeStep`). Once `now` reaches `swapDueUntil` with the hold still standing, the hold is let go and the
   * host's decision taken -- the launch every seat READY makes (a clan game: no countdown) -- as the action that met the
   * lapse would have taken it; so a lobby READY before the lapse launches at it with nothing more pressed. Once a return:
   * the hold let go, a later call answers null; null too where no hold stands (the swap asked, an abandon, a new host,
   * another clan option, the launch) or once launched.
   */
  swapLapse(now: number): PreMatchAction {
    if (this.swapDueHost === null || this.launched || now < this.swapDueUntil) return null;
    this.swapDueHost = null;
    return this.decide(now);
  }

  /** The room started the match (the launch, or the countdown's end on the room's clock). */
  markLaunched(): void {
    this.launched = true;
    this.deadline = null;
    this.asks.length = 0;                                             // WM.R21: the launch ends every ask
    this.returnedFromMatch = false;                                   // OT.R129 ends at the launch
    this.swapDueHost = null;
    this.launchHeldNow = false;                                       // LOBBY-READY-DELAY: no hold outlives a launch
  }

  view(now: number): PreMatchView {
    return {
      seats: [...this.seats.values()].map((s) => ({
        accountId: s.accountId, name: s.name, team: s.team, ready: s.ready, host: s.accountId === this.hostAccountId,
        // OT.R129 (LOBBY_AFTER_MATCH_FREE_OWNER): no gate after a return, so none drawn
        readyIn: s.accountId === this.hostAccountId && !this.returnedFromMatch ? Math.max(0, Math.ceil((s.entered + s.gateMs - now) / 1000)) : 0,
        ...(this.asks.includes(s.accountId) ? { queued: true as const } : {}),   // WM.R21: the mark
      })).concat(this.bots.map((b) => ({ accountId: -b.id, name: b.name, team: b.team, ready: this.cpuShownReady(b.id), host: false, readyIn: 0, bot: true as const }))),
      countdown: this.deadline === null || this.launched ? null : Math.max(0, Math.ceil((this.deadline - now) / 1000)),
      launched: this.launched,
      ...(this.returnedFromMatch ? { returned: true as const } : {}),   // LOBBY-READY-DELAY (OT.R129): for a page entering it fresh
      ...(this.loneStartRule() ? { loneStart: true as const } : {}),     // RESPAWN-LONE-START: the page's 356 valve let go
    };
  }

  /** RESPAWN-LONE-START (`RESPAWN_LONE_START_ADAPTATION`): the owner's departure applies to this game now (any seats). */
  private loneStartRule(): boolean {
    return this.loneStart && this.respawn();
  }

  // ---- inside ----

  /** A CPU's READY dot: always on (FBA.R3-R4), but in the FF lobby its own state (FF-5, FF.R9.2). */
  private cpuShownReady(id: number): boolean {
    return this.ff ? this.cpuReady.get(id)?.ready === true : true;
  }

  /**
   * The host's decision (`FUN_002c3cf0` D:L165373-165384 with `FUN_002c40c0`): every player ready and both sides
   * seated -- the launch, at once, whether a countdown runs or not; else 80% ready with both sides seated, no
   * countdown and no clan game (D:L165505) -- the countdown. The launch is asked, not assumed: `launched` is set when the room starts the match
   * (`markLaunched`, the bridge's at round 1), so a launch the room refused never leaves this state launched while the
   * room still waits (the fix round's B1).
   * FF-5 (product track, a server adaptation; plan 2026-10-27-ff-respawn-247-lobby.md FF.R9.2-R9.3): in the FF lobby
   * (`ff`) each CPU is a player here, its READY counted as a human's (BTL.R1: a bot is counted where players are), so the
   * same rule launches it -- with no human seated too (a bots-only match). Without `ff` no CPU is counted, as before.
   */
  private decide(now: number | null): PreMatchAction {
    if (this.launchHeldNow) return null;                                // LOBBY-READY-DELAY (OT.R129): the rotation's gap holds it
    const humans = [...this.seats.values()].filter((s) => s.team !== null && !s.away);
    const cpus = this.ff ? this.bots.map((b) => this.cpuReady.get(b.id)?.ready === true) : [];
    const players = humans.length + cpus.length;
    const ready = humans.filter((s) => s.ready).length + cpus.filter(Boolean).length;
    if (!players || !this.sidesSeated(HELD_SIDE_STARTS_NOTHING_ADAPTATION)) return null;
    if (this.swapHeld(now)) return null;                                // OT.R129's guard: no launch before the swap due
    if (ready === players) return { kind: 'launch' };
    if (now !== null && this.deadline === null && !this.clanGame && ready >= players * EIGHTY_READY_FRACTION_READING) return this.startCountdown(now);
    return null;
  }

  /**
   * OT.R129's guard (`swapDueHost`) standing at `now`: until its lapse (`swapDueUntil`), read and let go here; with no clock
   * (`decide(null)`: the swap itself) it stands as the last clock left it -- the room's step lets it go at the lapse
   * (`swapLapse`) and the bots' list reads it on its own clock (`setBots`), so no clockless decision holds past it (S1).
   */
  private swapHeld(now: number | null): boolean {
    if (now !== null) this.lapseSwap(now);
    return this.swapDueHost !== null;
  }

  /** OT.R129's guard let go once `now` reaches its lapse (`swapDueUntil`); nothing decided here. */
  private lapseSwap(now: number): void {
    if (this.swapDueHost !== null && now >= this.swapDueUntil) this.swapDueHost = null;
  }

  private startCountdown(now: number): PreMatchAction {
    this.deadline = now + LAUNCH_COUNTDOWN_S_READING * 1000;
    return { kind: 'countdown', seconds: LAUNCH_COUNTDOWN_S_READING };
  }

  /**
   * Both sides seated ("There must be players on both teams to launch", UIMnLOC 356; `FUN_002c3cf0` D:L165327-165352) --
   * or, RESPAWN-LONE-START (`RESPAWN_LONE_START_ADAPTATION`, the owner's departure), a respawn game with anyone on a side.
   * `here`: the seats only held left out (HELD_SIDE_STARTS_NOTHING_ADAPTATION).
   */
  private sidesSeated(here = false): boolean {
    const seats = [...[...this.seats.values()].filter((s) => !s.away && !(here && s.held)), ...this.bots];
    if (seats.some((s) => s.team === 'seal') && seats.some((s) => s.team === 'terrorist')) return true;
    return respawnLoneStart(this.respawn(), seats.filter((s) => s.team !== null).length, this.loneStart);
  }
}
