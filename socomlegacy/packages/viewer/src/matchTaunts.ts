import type { GameAudio } from './audio';
import { ExchangeInput } from './exchangeInput';
import type { Input, PadButton } from './gamepad';
import type { Hud, HudQuad, HudTri } from './hud';
import type { PART_DEPS } from './matchNet';
import { MENU_STICK_ADAPTATION, MenuStickGuard, MenuStickReader, stickMoving, stickWalk } from './menuStick';
import type { ServerEvent } from './net/protocol';
import type { NetPage, NetPageDeps } from './netPage';
import type { SoundData } from './soundData';
import type { TauntData } from './tauntData';
import { drawTaunts } from './tauntLayout';
import type { ChatColumn, ChatEntry, NodeActionMenu, TauntMenu } from './tauntMenu';
import { tauntText } from './tauntSettings';
import { TAUNT_SLOTS } from './taunts';
import { botDisplayName, plainBotText } from './botPresentation';
import { mountHeadset, type Headset } from './voice/headset';
import { TalkInput, controllerTalkBinding } from './voice/talkInput';
import { controllerConfigs } from './controllerConfigs';

/**
 * TAUNTS (web research 301): the Chat menu's TAUNTS -- tap Circle (TeamCommand, `FUN_002344e0`), TAUNTS, then CHARACTER
 * TAUNT (`0x3b + rand%7`) or CUSTOM TAUNT 01-05 (`0x36..0x3a`) -- written once for both pages' matches: `/testroom`
 * (`./main`) and the front end's (`./matchMount`, the original's place: ONLINE, a game). The part owns the menu
 * (`./tauntMenu`), its draw on the HUD's overlay (`./tauntLayout`), the send (`NetPage`'s client, the room routes it:
 * the enemy team and the sender's echo, `packages/match/src/room.ts`), the room's taunts heard (`./matchNet`
 * `PART_DEPS.taunts`: `netDeps`) -- the HUD's message line in colour 5 and the character's recorded vocal through the
 * match's sound (`./matchSound`'s `GameAudio`, a placed stream for another's) -- and the pad while the menu is open.
 * The five texts are the page's (`custom`): the card's `MPTAUNTMSG1..5` (`./tauntSettings`). Nothing here imports
 * `./main` or reads page markup (OT.R12).
 *
 * Sprint 20, SVC-20b-page (W20.R9: one state machine): the menu is the talk input's (`./voice/talkInput` `TalkInput.menu`),
 * which the part holds and feeds once a frame; CIRCLE held past 0.3 s is the talk, its flag handed back by `pad` for the
 * voice client (`./voice/voiceClient`). The round's preset is Default (OQ-6: no options row yet); RUN AND TALK is the START
 * menu's (MATCH-01, `runAndTalk`), OFF until it is turned on.
 *
 * SVC-22b (research 226 §5): the part makes the headset UX (`./voice/headset`) both pages hand the voice client
 * (`headset`): its lines on the HUD's message line, the pad's loss and the window's focus as the talk input's
 * `padPresent` / `focused` (browser releases, research 197 §2), the round's phase for VOICE MODULATION, and the DEV talk
 * key (V) put into the held set as CIRCLE -- the same talk input, no second state machine (W20.R9).
 *
 * Input ownership (research 301 §7, a browser safeguard): while the menu holds the pad, the game's lanes take nothing,
 * a button it took stays the menu's until let go (`./exchangeInput`), and its opening lets the trigger go and cancels
 * an uncommitted held grenade (`release`: no throw, no ammunition spent) -- before the trigger lane hears R1 let go.
 *
 * WM-STICK (OT.R130; a browser adaptation behind `./menuStick` `MENU_STICK_ADAPTATION`): the left stick's flick moves
 * the selection as the d-pad's Up / Down do, and the guard decides whose the stick is -- a living player moving when the
 * menu opens keeps walking on it (`pad`'s `walk`: the move pair handed on past the ownership), the menu taking the d-pad
 * alone until he has stood still 100 ms; standing at the open, the stick is the menu's at once. The guard is the owner's
 * ruled DEPARTURE from the original (OT.R130): a capture of the original (r0004, n = 1; the bucket
 * gate-runner/shadow/out/2026-11-15/q10-hitreg/circle-popup-walk/) measured that with this menu open the ORIGINAL DOES
 * NOT WALK (forward held 3 s moved 0.00 u, against 62.7 u in 1 s closed) -- the stop `./exchangeInput` makes, which
 * the adaptation off keeps.
 */

/** The part's `NetPage` hooks, as `PART_DEPS.taunts` lists them. */
export type MatchTauntsNetDeps = Required<Pick<NetPageDeps, (typeof PART_DEPS)['taunts'][number]>>;

/** A taunt the page heard (the browser spec's hook, `state`). */
export interface HeardTaunt { sender: number; request: number; text: string; sound: string | null; result: string }

/** What the part reads. */
export interface MatchTauntsDeps {
  net(): NetPage | null;
  hud: Pick<Hud, 'postMessage'>;
  /** The match's audio (`./matchSound` `MatchSound.audio`): the menu's `.TCM_SLIDE` / `.TCM_SELECT`, the vocals' streams. */
  audio: Pick<GameAudio, 'play' | 'playStream'>;
  /** The five as the page holds them (the card's, else the defaults `dlgNetLogin` set); null for one not held. */
  custom(): readonly (string | null)[];
  /** Another screen holds the pad (the loading hold, the ARMORY, WEAPON EXCHANGE, the R2 inventory): no menu opens. */
  otherMenu(): boolean;
  /** The trigger let go and an uncommitted held grenade cancelled (no throw), as the menu takes the pad. */
  release(): void;
  /** Seconds (the menu's clock); absent, `performance.now()`. */
  clock?(): number;
  /** The rows of the menu's other roots (`./matchChat` `entries`: TACTICAL ORDERS, MESSAGES); absent, none. */
  entries?(root: number): ChatEntry[];
  /**
   * Lane SJ R3 (research 174 section 10): the map's NODEACTION root and rows and the tcm press's ask, the action part's
   * (`./actionPage` `ActionPage.nodeAction`, `takeNodeActionAsk`); absent, no NODEACTION root (`./tauntMenu`).
   */
  nodeAction?(): NodeActionMenu | null;
  takeNodeActionAsk?(): boolean;
  /** The headset UX (SVC-22b); absent, the part's own on the page's window, document and pads, its lines on `hud`. */
  headset?: Headset;
  /**
   * MATCH-01 (research 266 §8.4): RUN AND TALK as the START menu leaves it (`DAT_0044d4f8`, `./startMenu`
   * `StartMenu.runAndTalk`), read each frame; absent, OFF (the global is .bss).
   */
  runAndTalk?(): boolean;
  /**
   * MATCH-02 (research 266 §8.10): ABORT confirmed, `mission_abort` held (`./matchAbort` `MatchAbort.aborting`): the
   * state-4 ticks hold the talk flag off (`FUN_0030e6e0(voice, 0)`, `FUN_002a9b30` D:L150618); absent, never.
   */
  aborting?(): boolean;
  /** ONL-16b (W20.R9): the game lobby's talk input, handed on at the launch (`./gameLobbyHost` `LobbyTalk`); absent, a new one. */
  talk?: { adopt(deps: ConstructorParameters<typeof TalkInput>[0]): TalkInput; release?(deps: ConstructorParameters<typeof TalkInput>[0]): void };
}

/** The browser spec's view of the part. */
export interface TauntsState {
  open: boolean; root: number; row: number; depth: number; nextSend: number; cooldowns: number[]; voiceHeld: boolean;
  /** Another root's open columns (`./matchChat`'s rows: TACTICAL ORDERS, MESSAGES); none on TAUNTS. */
  columns: ChatColumn[];
  /** SVC-23f: the roots drawn, in the tree's order (`./tauntMenu`: SPECTATORS while a spectator is present). */
  roots: number[];
  defaults: string[]; custom: string[]; received: HeardTaunt[];
  /** R182 (a browser instrument): seconds left on the TeamCommand hold (`TalkInput.holdLeft`); 0 once a tap opens the menu. */
  teamCommandHold: number;
  /** R185(a) (a browser instrument): the forced closes that added the hold (`TalkInput.forcedHeldCloses`). */
  forcedHeldCloses: number;
}

export interface MatchTaunts {
  readonly menu: TauntMenu;
  /** The talk input that owns the menu (W20.R9): its flag is `pad`'s `talk`. */
  readonly talk: TalkInput;
  /** The headset UX (SVC-22b) the voice client takes (`mountVoice`'s `headset`). */
  readonly headset: Headset;
  isOpen(): boolean;
  /** The map's sound data (`./soundData`'s `taunts`: the vocals, the defaults, the captions); null between maps. */
  setData(data: SoundData | null): void;
  /** The five as the menu shows and sends them: the page's, a HudCLOC key resolved, else the disc's defaults. */
  texts(): string[];
  /** The room's taunts heard (`PART_DEPS.taunts`). */
  netDeps(): MatchTauntsNetDeps;
  /**
   * The pad's frame, before the game's lanes: the buttons held (`padButtonsDown`) to the talk input and its menu; whether
   * the menu holds the pad, the input the game's lanes get -- none while it does, a button it took held off until let go --
   * and the talk flag (SVC-20b-page: the voice client's `pad`).
   */
  pad(held: ReadonlySet<PadButton>, input: Input): { owns: boolean; input: Input; talk: boolean; walk: boolean };
  /**
   * WM-STICK (OT.R130): the open menu's stick still the soldier's, as the last `pad` left it -- the pages' camera not
   * suspended for the menu then (`fly.setInputSuspended`).
   */
  walking(): boolean;
  /** The menu on the HUD's overlay (layer 1, beside the R2 inventory and WEAPON EXCHANGE). */
  draw(frame: { width: number; height: number }, sizes: Record<string, { width: number; height: number }>): { quads: HudQuad[]; tris: HudTri[] };
  /** Closed (a death, another screen's opening, a new map). */
  /**
   * The command menu's close forced from outside. `hold: false` (a browser tool's close, the taunt dev editor's opening):
   * no 0.3 s hold on an idle menu -- r0004's close holds it for its 16 counted callers only (R4P-318's review).
   */
  reset(o?: { hold?: boolean }): void;
  state(): TauntsState;
  /** Everything let go: the menu closed, its held buttons forgotten, the map's data and the heard list gone. */
  dispose(): void;
}

/** The menu's root rows, as `FUN_002344e0` builds them; TAUNTS here, TACTICAL ORDERS and MESSAGES `./matchChat`'s (research 302 §3). */
const UNSUPPORTED = 'NOT WIRED IN THIS BUILD';

/** How many heard taunts the dedup remembers (a sender's request once: research 301 §7). */
const HEARD_KEPT = 100;

/**
 * DEATH_CLOSE_IDLE_TIMER_READING (AD-10, research 227 §2.9): the death edge (`FUN_001f7ff0` D:L56631-56644) calls
 * `FUN_00235300(menu, 0)` whether or not the menu is open, which sets the shared TeamCommand timer `+0xdb4` to 0.3 s
 * (D:L83944-83946) and the menu's state to 3 (D:L83947-83951). The port closes an open menu through the talk input's
 * own close (its 0.3 s timer, `./voice/talkInput` `VOICE_TALK_LOCKOUT_READING.menuClose`), and since R4P-318's fold
 * (b) an idle closed menu at the edge too: r0004's close `FUN_002d1d20` runs the 0.3 s hold in every state but 6
 * (atlas-parity's L138 read, spot-checked at its lines, 2026-11-29; r0001's `FUN_00235300` the same, D:L83944-83946), so a tap inside it opens
 * nothing. A talk under way (route A, the menu's state 5) is ended at the edge, r0004's close clearing the talk flag
 * (`FUN_002d1d20` D4:L181759-181763, reached from the death edge D4:L61775; `./voice/talkInput` `TalkInput.closeMenu`).
 * [reading, pending review: R4P-318]
 */
export const DEATH_CLOSE_IDLE_TIMER_READING = 'every close' as const;

/**
 * CLOSE_TALK_REARM_READING (R4P-318, research 227 §3): after r0004's close ends route A's talk (`FUN_002d1d20`
 * D4:L181759-181763 zeroes the hold counter `+0xdc8` and the press latch `+0xdcc`), a TeamCommand still held does not
 * talk again and its release opens no menu: read in r0004's `FUN_002359a0` (the same address as r0001's, called from
 * the tick at r4 0x2d1f40; the review's F3, 2026-11-24) -- the latch `+0xdcc` is set only with the button fully up
 * (r4 0x2359d4-0x2359e4), a held button talks only with it (r4 0x235bd0-0x235bd4), and the release opens the menu only
 * with it (r4 0x235c84-0x235c88). So the button is ignored until let go. Capture C318-1's row "killed while holding
 * TeamCommand past 0.3 s" would prove it. [reading]
 */
export const CLOSE_TALK_REARM_READING = 'ignored until let go' as const;

export function mountTaunts(d: MatchTauntsDeps): MatchTaunts {
  const clock = d.clock ?? ((): number => performance.now() / 1000);
  let data: TauntData | null = null;
  let request = 0;
  const heard: HeardTaunt[] = [];
  const consume = new ExchangeInput();
  /** WM-STICK (OT.R130): the stick's flicks and whose the stick is while the menu is open. */
  const stick = new MenuStickReader();
  const guard = new MenuStickGuard();
  const headset = d.headset ?? mountHeadset({ line: (text) => { d.hud.postMessage(text); } });
  const texts = (): string[] => {
    const own = d.custom();
    return Array.from({ length: TAUNT_SLOTS }, (_, i) => tauntText(own[i] ?? null, data?.captions ?? {}, data?.defaults[i] ?? ''));
  };
  const menuDeps: ConstructorParameters<typeof TalkInput>[0] = {
    custom: texts,
    ...(d.entries ? { entries: (root: number) => d.entries!(root) } : {}),
    ...(d.nodeAction ? { nodeAction: () => d.nodeAction!() } : {}),             // lane SJ R3
    ...(d.takeNodeActionAsk ? { takeNodeActionAsk: () => d.takeNodeActionAsk!() } : {}),
    // AD-10: the roots drawn by the page's role (`./tauntMenu` `rootEnabled`), read at each opening.
    role: () => { const g = d.net()?.gate(); return { alive: !!g?.alive, spectator: !!g?.spectator }; },
    // OBF-20 (the review's F1): on from the resume's last request (`NetClient.requestFloor`), never under it.
    send: (choice) => { if (screens()) return; const c = d.net()?.client; request = Math.max(request, c?.requestFloor?.('taunt') ?? 0) + 1; c?.send({ type: 'taunt', ...choice, request }); },
    sound: (name) => { d.audio.play(name, null); },
    // A parked root or row stays visible and does nothing (research 301 §3, 302 §3); a development build says so on the message line.
    unsupported: (name) => { if (import.meta.env.DEV) d.hud.postMessage(`${name}: ${UNSUPPORTED}`); },
  };
  /**
   * OBF-31 (`./matchSound` `ROUND_SCREENS_STOP_ALL_READING`; the review's F1): a round screen up -- MPExitState alone is
   * ticked (`FUN_002ce9e0` D:L171877-171888), so no vocal plays and the menu neither opens nor sends; the room's
   * acceptance is the room's. Absent (no NetPage), never.
   */
  const screens = (): boolean => d.net()?.screenUp?.() ?? false;
  const talk = d.talk?.adopt(menuDeps) ?? new TalkInput(menuDeps);
  const menu = talk.menu;
  /** The page's actor alive on the last pad frame: the death edge's other half (`DAT_00408f08`, D:L56754). */
  let wasAlive = false;
  /** The room's taunt: once a sender's request; its text on the message line, a character's vocal at the sender. */
  const taunt = (ev: Extract<ServerEvent, { type: 'taunt' }>): void => {
    if (heard.some((t) => t.sender === ev.sender && t.request === ev.request)) return;
    const vocal = ev.vocal === null ? null : data?.vocals[ev.team]?.[ev.char]?.[ev.vocal] ?? null;
    const name = botDisplayName(ev.name, d.net()?.isBot?.(ev.sender) === true);
    const text = ev.text !== null ? `${name} : ${plainBotText(ev.text)}` : vocal?.text.replace(/%s/g, () => name) ?? `${name}: ORIGINAL TAUNT RECORD UNRESOLVED`;
    // The sender's own echo unplaced (`FUN_00343550`), another's at its body (`FUN_00342b20`: range and pan, research 301 §4).
    const own = ev.sender === d.net()?.client.id;
    const result = vocal ? (screens() ? 'screens' : d.audio.playStream(vocal.sound, own ? null : ev.at)) : ev.vocal === null ? 'text' : 'unsupported';   // OBF-31
    // HUD colour 5 (128,64,64,100): `0x005e7e98` -> `FUN_002b6530`, the table `FUN_002b7530` (research 301 §8).
    d.hud.postMessage([{ text, scale: 0.9, rgb: [1, 0.5, 0.5], opacity: 100 / 128 }]);
    heard.push({ sender: ev.sender, request: ev.request, text: plainBotText(text), sound: vocal?.sound ?? null, result });
    if (heard.length > HEARD_KEPT) heard.shift();
  };
  return {
    menu,
    talk,
    headset,
    isOpen: () => menu.isOpen(),
    setData: (s) => {
      data = s?.taunts ?? null; menu.reset(); guard.reset();   // WM-STICK: every close resets the guard (the review's F1)
      // LANE SJ-CARRY round 7: the map's data dropped (no map) ends the match's radio ask -- the port's own housekeeping,
      // labelled (no original: a map's replacement is the page's); the rule kept is `../tauntMenu` `RADIO_ASK_KEPT_READING`.
      if (!s) d.takeNodeActionAsk?.();
    },
    texts,
    netDeps: () => ({ taunt }),
    pad: (held, input) => {
      const gate = d.net()?.gate();
      // AD-10 (C86; research 227 §2.9): online, TeamCommand's release opens the menu for any actor -- the life test is
      // offline's only (`FUN_002359a0` D:L84284-84298); what it shows is each root's enable for the page's role
      // (`./tauntMenu` `rootEnabled`). AD-11 (C47; research 227 §2.10): an online spectator's opens too, on his tree,
      // RADIO alone (`FUN_001fa360` D:L57441-57448, `FUN_00232bc0`'s branch 2 D:L83641-83645: `./tauntMenu`
      // `SPECTATOR_ROOT_ORDER`); while it is open the pad is the menu's (`owns`), so the spectator's camera takes none
      // of it (the pages' `menuOpen` holds `taunts.isOpen()` for `NetPage.spectatorPad` and its keys).
      const allowed = !!data && !!gate?.inMatch && !d.otherMenu() && !screens();   // OBF-31: not under the round screens
      // The death edge (`FUN_001f7ff0` D:L56631-56644): the viewed actor alive on the last frame (`DAT_00408f08`,
      // D:L56754) and dead now, and it is the page's own (D:L56641-56642; a living player views itself), closes the menu
      // once -- `FUN_00235300(menu, 0)`, a close's 0.3 s timer -- through the talk input's own close; not a gate: the dead
      // reopen it. An idle closed menu at the edge gets the close's 0.3 s too (`DEATH_CLOSE_IDLE_TIMER_READING`, R4P-318
      // fold (b)); a route-A talk under way is ended at the edge, before this frame's input (R4P-318: r0004
      // `FUN_002d1d20` D4:L181759-181763, from D4:L61775; `CLOSE_TALK_REARM_READING`).
      const alive = !!gate?.alive;
      const died = wasAlive && !alive;
      wasAlive = alive;
      if (died) talk.closeMenu(clock());
      // The talk's own gate (`./voice/talkInput` `talkAllowed`): in a match, no other screen over it. The dead and the
      // spectators talk too -- the online talk routes carry no alive test (`VOICE_DEAD_TALK_READING`, research 170 C4,
      // the strong reading); the room puts them on their own channel (constraint 3).
      const wasOpen = menu.isOpen();
      // WM-STICK (OT.R130): the flick read every frame (its arming follows the stick); on a menu already open whose stick
      // is the menu's (the guard as the last frame left it), Up / Down is the d-pad's press for this frame. "Moving" is
      // the frame's move pair (`./menuStick` `stickMoving`), a living player's only: the dead walk no soldier.
      const flick = stick.read(input);
      const moving = alive && stickMoving(input);
      const stickPress = MENU_STICK_ADAPTATION && wasOpen && guard.menuHas() && (flick === 'Up' || flick === 'Down') ? flick : null;
      // SVC-22b: the pad's loss and the window's focus release the talk (browser adaptations); the DEV key is CIRCLE.
      const h = headset.frame({ phase: 'round', spectator: !!gate?.spectator });
      // OPT-14 (research 344 §7): the round's TeamCommand button is the active controller config's; the development key
      // stands for TeamCommand in every preset (OT.R29: a preset changes the pad's map only, never the keys).
      const preset = controllerConfigs.active;
      const keys = [...headset.keys('round')].map((b) => (b === 'Circle' ? controllerTalkBinding(preset).teamCommand : b));
      if (stickPress) keys.push(stickPress);
      const now = clock();
      const f = talk.frame(now, keys.length ? new Set([...held, ...keys]) : held, {
        phase: 'round', preset, runAndTalk: d.runAndTalk?.() ?? false, menuAllowed: allowed && !died, talkAllowed: !!gate?.inMatch && !d.otherMenu() && !(d.aborting?.() ?? false),
        lateJoiner: false, padPresent: h.padPresent, focused: h.focused,
      });
      const owns = wasOpen || menu.isOpen();
      if (owns) d.release();
      // WM-STICK (OT.R130): the guard stepped every frame after the menu's step (opened this frame, its stick is decided on
      // this frame's). Closed this frame, the stick it left is the soldier's as it was, so a walking player loses no frame.
      const soldier = guard.soldierHas();
      const soldierNow = MENU_STICK_ADAPTATION && guard.frame(menu.isOpen(), moving, now);
      const walk = MENU_STICK_ADAPTATION && owns && (soldierNow || (!menu.isOpen() && soldier));
      const out = consume.frame(input, owns);
      if (walk) Object.assign(out, stickWalk(input));   // the move pair, and the look pair: departures (OT.R130; the controller's ruling 2026-11-15) -- the original blocks both
      return { owns, input: out, talk: f.talk, walk };
    },
    walking: () => MENU_STICK_ADAPTATION && menu.isOpen() && guard.soldierHas(),
    draw: (frame, sizes) => drawTaunts(frame, menu.state(), texts(), clock(), sizes),
    // A forced close (the START menu's opening, `FUN_00204a40` D:L61936, r4 0x204a64, through the pages' `opened`; the
    // HUD's round reset, r0001 `FUN_001fb790` D:L57725, r4 0x1fb9e8, online at each round's reset, D:L149757): r0004's
    // close ends a route-A talk and holds 0.3 s (R4P-318, `TalkInput.closeMenu`). The round's reset reaches it through
    // `./matchMount`'s `roundClear`, every console's round start, not a seat's own respawn (LATER 1525; research 227 §3's
    // `DEATH_CLOSE_IDLE_TIMER_READING` row, the review's F2), and through the solo page's `clearAir`. The round's
    // `abandoned` (through `clearAir`) is the original's level leave, which runs the same close (r0004 `FUN_001f1bb0`
    // D4:L58438 -> `FUN_002adaa0` D4:L160543 -> `FUN_001fb790` D4:L62857; R182's reviews, re-filed from "a browser
    // adaptation" -- reading, pending review). The hold counts down by wall clock here, by the menu's frame dt there
    // (`FUN_002d1e90` D4:L181800-181803), which runs no frames through a load: the port's hold is at most the original's.
    // The taunt dev editor's opening is a browser tool (`hold: false`, no hold on an idle menu).
    reset: (o) => { talk.closeMenu(clock(), o?.hold ?? true); if (menu.isOpen()) menu.reset(); guard.reset(); },   // Codex cx-318-voice: a closed menu's pending press kept (`TalkInput.closeMenu`)
    state: () => ({ ...menu.state(), defaults: [...(data?.defaults ?? [])], custom: texts(), received: [...heard], teamCommandHold: talk.holdLeft(clock()), forcedHeldCloses: talk.forcedHeldCloses() }),
    // LANE SJ-CARRY round 7: the teardown ends a pending radio ask (`d.takeNodeActionAsk`), so no menu opens from it in the
    // next match -- the port's own housekeeping, labelled (a match's teardown has no original); while the match lives the
    // ask is kept as the original keeps its bit, cleared only by its reader (D:L84265, `RADIO_ASK_KEPT_READING`).
    dispose: () => { d.takeNodeActionAsk?.(); menu.reset(); guard.reset(); consume.blur(); data = null; heard.length = 0; if (!d.headset) headset.dispose(); d.talk?.release?.(menuDeps); },   // `LobbyTalk.release`: the lobby's talk input keeps no finished match
  };
}
