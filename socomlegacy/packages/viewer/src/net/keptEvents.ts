// src/net/keptEvents.ts -- the room's events a page's lobby connection kept before the page joined: folded, not presented

/**
 * JOINER_KEPT_PRESENTATION_READING (the coordinator's rulings R2737 and R2749, a reading: THE ADOPTION IS THE WELCOME). A
 * page that comes into a room through its lobby's connection presents, from the adoption on, exactly what a page welcomed
 * directly at that tick into that room state presents. The events the lobby's connection kept while the map loaded fold
 * into STATE (the world as adopted, the bomb's view and its valve, the score, the round and its decision, the turrets,
 * the switches' use, the bodies) and present NOTHING: no line, music, HUD announcement, radio voice, strike, kill-feed
 * line, shot, impact, reload sound, hurt voice, taunt, communication, blast or pickup sound. A page welcomed directly
 * presents nothing of what came before its welcome (LATER 155, `RoundAudio.markDecided`; `JOIN_SILENT_READING`); this is
 * the same rule for the kept events. THREE DOORS replay kept events, and each must fold state and present nothing: the
 * front end's match mount's deferred replay (`NetPage.replayAdopted`, `../matchMount` `join`), NetPage's constructor
 * replay (an adopter that does not defer), and the Xbox lite runtime's `hear` over `adopt.events`
 * (`../xboxPrototype/walkingRuntime.ts`, which holds no NetPage). A door runs its replay inside `replayKeptEvents` (or
 * `enterKeptReplay` / `leaveKeptReplay`, marking each event); a sink that presents asks `replayingKept()`, and a follower
 * that holds the event handles it inside `asKept(ev, ...)` (or asks `isKeptEvent(ev)`), so a door that hands kept events
 * to its followers after its own replay still presents nothing for them.
 *
 * One kept event is not a joiner's and is heard: a launch's own round start (`LAUNCH_KEPT_START_READING`, below).
 *
 * The evidence is a reading: the original replays a joiner's non-zero action valves (`FUN_002b4440` D:L156767, research
 * 92 s1) and lays his world without its effects (`JOIN_SILENT_READING`); what its late joiner hears of a bomb's result,
 * a plant, a pickup or a radio strike made before he came is not traced. The reading not built: each kept cue dated by
 * its own tick, the steps already passed dropped (`LATE_STREAM_DATA_READING`'s rule; the wire dates a detonation and a
 * defuse, not a pickup or a plant). Settled by: a console joining during a bomb's result hold, during a plant's fuse,
 * after a pickup, and during a radio strike. No three, no DOM: a door without a NetPage consults it as it is.
 *
 * L4 (the review of 150cf52954): the signal (`depth`), the marks and the receipt stamp's `welcomeTick` and `unstamped`
 * below are the PROCESS's, not a page's -- right while every door's replay runs synchronously (one replay at a time, left
 * in a `finally`) and one connection is heard at a time; two connections heard at once share `welcomeTick`, and a test
 * that leaves a replay open leaks it into the next. L5: NetPage copies its deps once at its construction (`keptSilent`):
 * a dep reassigned after it, a prototype method or a getter does not reach the page, and a new presentation dep is silent
 * for a kept event only once it is listed there (`KEPT_SILENT_DEPS`).
 */
export const JOINER_KEPT_PRESENTATION_READING = 'silent' as const;

/**
 * JOINER_KEPT_PRESENTATION_READING (L7 of the review of 150cf52954): the room's events that are a presentation and nothing
 * else -- another's shot and its impact, a reload's sound, a hurt voice, a taunt, a radio communication, a chat line, a
 * flinch or a pushed pose, a blast's knock and ring, a scene's round -- which no door takes when kept: they hold no state
 * to fold. ONE list for the three doors (NetPage's `event`, the lite runtime's `hear`) and for the lobby's keep, which does
 * not keep them (`../gameLobbyHost` `LOBBY_HOST_NOT_KEPT`).
 */
export const KEPT_PRESENTATION_EVENTS: ReadonlySet<string> = new Set(['shot', 'impact', 'reloadSound', 'hurtVoice', 'taunt', 'communication', 'chat', 'flinch', 'motion', 'blast', 'sceneRound']);

const kept = new WeakSet<object>();
let depth = 0;

/** A door's replay of kept events begins: `replayingKept()` is true until the matching `leaveKeptReplay`. */
export function enterKeptReplay(): void { depth++; }

/** The replay `enterKeptReplay` began ends (in a `finally`: never left open). */
export function leaveKeptReplay(): void { if (depth > 0) depth--; }

/** `ev` is one the room sent before this page joined (its lobby's connection kept it). */
export function markKeptEvent(ev: object): void { kept.add(ev); }

/** Whether `ev` was marked kept by a door's replay. */
export function isKeptEvent(ev: object): boolean { return kept.has(ev); }

/** Whether a door's replay of kept events runs now: what a sink would present now is a kept event's, presented never. */
export function replayingKept(): boolean { return depth > 0; }

/**
 * A follower's handling of `ev` (`run`), inside the kept replay when `ev` is a kept event -- so every sink it reaches
 * (the round audio's queue, the effects, a sound) presents nothing for it, even when a door hands the kept events to its
 * followers after its own replay (the Xbox lite runtime's objectives, census `xp-lite-kept`); the same event identity,
 * not a copy, must reach the follower.
 */
export function asKept<T>(ev: object, run: () => T): T {
  if (!kept.has(ev)) return run();
  enterKeptReplay();
  try { return run(); } finally { leaveKeptReplay(); }
}

/**
 * The room tick each event was HEARD at (the coordinator's word on R2749's limit of the fold): the connection's newest
 * snapshot tick when its dispatch handed the event on (`NetClient.event`, its one `noteHeard` line) -- a welcome its own
 * `tick`; an event heard after a welcome and before any snapshot, that welcome's tick; one with neither (not a room
 * order: the welcome is a socket's first event) held unstamped, at most HEARD_UNSTAMPED_MAX, until the next event that
 * carries a snapshot tick stamps them with it. Every event every page hears is stamped and nobody reads the stamp but a
 * kept replay (`heardTickOf`): it changes nothing the test room, a direct welcome, a spectator or the lite page do, and a
 * WeakMap keyed by the event holds nothing past its event. A keeper must keep events BY REFERENCE (GameSocketHost's
 * hand, LobbyMatch.event, the mount's and the lite page's pending): a copy loses the stamp, and a kept timed event with
 * no stamp is dropped by the replay (R2737). A reconnect or resume of the same connection keeps ONE room clock (the
 * room's tick runs on; a resumed welcome names it), so stamps from before the gap stay comparable.
 */
const heard = new WeakMap<object, number>();
let welcomeTick: number | null = null;
const unstamped: object[] = [];
const HEARD_UNSTAMPED_MAX = 64;

/** `ev` heard by a connection whose newest snapshot tick is `tick` (null: none yet). */
export function noteHeard(ev: object, tick: number | null): void {
  const w = ev as { type?: unknown; tick?: unknown };
  if (w.type === 'welcome' && typeof w.tick === 'number') { welcomeTick = w.tick; heard.set(ev, w.tick); return; }
  if (tick !== null && unstamped.length > 0) { for (const e of unstamped) heard.set(e, tick); unstamped.length = 0; }
  const at = tick ?? welcomeTick;
  if (at !== null) { heard.set(ev, at); return; }
  if (unstamped.length < HEARD_UNSTAMPED_MAX) unstamped.push(ev);
}

/** The room tick `ev` was heard at, or null (unstamped: a copy, or heard with no tick yet). */
export function heardTickOf(ev: object): number | null { return heard.get(ev) ?? null; }

/**
 * The second reader's (2) on row C85c: a kept event of a round the connection had already LEFT when the page adopted it.
 * The lobby's client takes a later round's snapshot on no world (`NetClient.newEpoch`: the round's reset, nothing to
 * reset), the page's world is laid as adopted in that later round (`NetClient.setWorld`), and that round's kept
 * `roundStart` then resets nothing (`newEpoch` false: the client is there already). So a kept event of an earlier round
 * folds nothing into the world: the room's round start cleared it (`WorldState.reset`: the uses, `FUN_002b5510`
 * D:L157445-157456). NetPage's replay marks such events (`markKeptPassed`, by the round of the latest kept welcome or
 * round start against the client's at the adoption); a follower that folds into the world asks `keptOfPassedRound`.
 * Everything else of such an event (the score, the bomb's view, the round audio's closure) folds as before: a later
 * event of the adopted round names its state.
 */
const passed = new WeakSet<object>();

/** `ev` is a kept event of a round the client had left at the adoption (`keptOfPassedRound`). */
export function markKeptPassed(ev: object): void { passed.add(ev); }

/** Whether `ev` was kept from a round the world as adopted has passed: it folds nothing into the world. */
export function keptOfPassedRound(ev: object): boolean { return passed.has(ev); }

/**
 * LAUNCH_KEPT_START_READING (ROUND1-INTRO; research 124 s12): the one kept event whose cue is heard, a launch's own round
 * start. A lobby's loading screen stands until the room's round 1 starts (`../lobbyMatch` `CLIENT_ROUND_WAIT_READING`), so
 * the match is made just after it and that `roundStart` is ALWAYS kept: the seat is no joiner, it was in the round from its
 * start. That a console seated from the start plays the intro is a READING: each map's `objectives` script picks it by the
 * console's own `player_team` (research 124 s5), and every console running its own copy of that script is traced for MP6
 * alone (research 191 s2.6). Settled by: two consoles' audio at a round's start on another map. So its intro is dated by the room's clock and heard at its own moment, a step already past let go (`LATE_STREAM_DATA_READING`).
 *
 * Told by the room's own words: `startRound` spawns each seat of the round, then sends the `roundStart`. A start is the
 * seat's own when it is round 1's, the seat's `spawn` was kept before it and after the latest kept welcome, and its
 * `ghosts` do not name the seat. Everyone else hears nothing, as before: a later joiner and a seat the start passed by (no
 * spawn, or one after it; a member whose load ended after the room stopped waiting for it is one), a reconnect (a welcome
 * after it), a later round's start, and a spectator (never spawned): one who comes in within the start's WAIT, and one in
 * the lobby from the launch, who hears round 2's. What the original plays either in round 1 is not traced: both stay silent.
 *
 * One of these for a door's replay: called with every kept event in order, it answers for the seat's own start the room's
 * ticks from it to the adoption (`at`), and null for anything else or with no tick known. `startTick`, not the receipt
 * stamp, which a connection that has no snapshot yet takes from its welcome.
 */
export const LAUNCH_KEPT_START_READING = 'heard at its own moment' as const;
export function keptLaunchStart(): (ev: object, self: number | null, at: number | null) => number | null {
  let spawned = false;
  return (ev, self, at) => {
    const e = ev as { type?: unknown; id?: unknown; round?: unknown; startTick?: unknown; ghosts?: readonly number[] };
    if (e.type === 'welcome') spawned = false;
    else if (e.type === 'spawn' && self !== null && e.id === self) spawned = true;
    else if (e.type === 'roundStart') {
      const own = spawned && e.round === 1 && self !== null && !e.ghosts?.includes(self) && !passed.has(ev);
      spawned = false;
      if (own && at !== null && typeof e.startTick === 'number') return Math.max(0, at - e.startTick);
    }
    return null;
  };
}
/** A door's replay in one call: each kept event marked and handed to `each`, inside the replay. */
export function replayKeptEvents<T extends object>(events: readonly T[], each: (ev: T) => void): void {
  enterKeptReplay();
  try { for (const ev of events) { markKeptEvent(ev); each(ev); } } finally { leaveKeptReplay(); }
}
