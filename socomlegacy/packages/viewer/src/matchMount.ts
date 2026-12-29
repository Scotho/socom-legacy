import { CROSSROADS_XMAS_REVISION } from '@s2u/archive/mapNames';
import { PerfPhases } from './perfPhases';
import { borrowHudSizes } from './hudDrawLists';
import { roomModeName } from './hudLayout';   // DGR A2 (OT.R137): the room's type names the caption
import { playForgeAmbients } from './forge/forgeObjects';
import { friendOrClanBySeat } from './streamerMode';
import { createForgeLighting, liftForgeFog, lightingFog, type ForgeLightingOptions } from './forge/lighting';
import { FrameGuard } from './frameGuard';
import { Scene, type Object3D } from 'three';
import { serialMatchWorker } from './serialMatchWorker';
import { freezeSceneMatrix } from './sceneMatrix';
import { probeFloor, probeGround, selectFloor, type Side } from '@s2u/scene';
import { BINOCULAR_CLIPS } from './binocularPose';
import { frameCanvas } from './brightness';
import { mapBrightnessKey, setMapInPlay } from './mapBrightness';
import { GameAudio, leanXboxAudio, type AudioStats } from './audio';
import { PLAY_CLIPS } from './animator';
import { buildBody, type BodyView } from './bodyView';
import { FlyCamera, gameCameraNear } from './camera';
import { ELF_DEFAULT_FOGCOL, fogForExtent, type FogSettings } from './fog';
import { gameSeatOf, voiceReportSocket } from './connectHost';
import type { GameLobbyHandOff } from './gameLobbyHost';
import { mergeInput, noInput, PadWatch, padInput, type Input, type PadSource } from './gamepad';
import { kbmAllowed, type KbmPage } from './kbmScope';
import { TacMap } from './tacMap';
import { hotkey } from './kit';
import { INVENTORY_MENU_KEYS_READING } from './inventoryMenu';
import { offeredQuickSlots, pageQuickStore, readQuickSlots } from './quickSlotsStore';
import { WheelNotches, wheelInventory } from './inventoryWheel';
import { graphicsBackendOverride, readGraphicsBackend, type GraphicsBackendPreference } from './graphicsBackend';
import { setWorldAnisotropy } from './experimentalWorldSampling';   // VS-6: the keeper's Texture filtering, live
import { GpuTimer, gpuTimeAsked, type GpuStats, type TimestampRendererLike } from './gpuStats';   // CPS GPU time: the dev-only GPU timer (`?devmode&gputime`)
import { devSwitches } from './source';            // CPS H9: the dev tools switch `./devTools` asks, for the hook's renderStats (not `./devTools`: it reaches the shell's fly gate, PAR-17)
import { frameCountsOf, frameOverlaysCulledOf, frameOverlaysOf, renderStats, type FrameCounts, type RenderStats } from './renderStats';   // CPS H9: PRF-4's counts on the match's renderer, a development build's only; H10: the effect-light overlays
import type { ForgePlayPort } from './forge/agent/play';
import { HostagePage } from './hostagePage';
import type { ViewerHook } from './hook';
import { Hud, ownHudName, spectatorHudView, validClientCount, type HudView } from './hud';
import { bindHudPointer } from './hudPointer';
import { mountHudEditor } from './hudEditor';
import { bindHudHistory } from './hudHistoryInput';
import { keepClearWatch } from './hudMessagePanel';
import { sessionGameDetails } from './scoreboard';
import { handRoundScreenBitmaps, type ArmoryBitmaps } from './roundScreens';
import { HudVoiceElement, shownVoice, voiceHudFrame } from './hudVoice';
import { teamTagInput, teamTags } from './hudTags';
import { readNameTags } from './nameTags';
import { readRangeReadout } from './rangeReadout';
import { readJoinLeaveLine } from './joinLeaveLine';
import { readRoundScore } from './roundScore';
import { NO_REGION, RegionCull, regionUnder } from './regionCull';
import { DEFAULT_LIGHTING, type Lighting } from './lighting';
import type { LoadedMap } from './loadMap';
import { firearmSlotPresent, itemIcon, PlayerLoadout } from './loadout';
import { dropModels, heldOfItem, WorldDrops } from './drops';
import { dropCopy } from './sights';
import { pickupKitOf } from './net/pickupRules';
import { finalCloseDialog, LOBBY_MATCH_EVENTS_ADAPTATION, loadKeeps, missionMapPath, type MatchHandle } from './lobbyMatch';
import { mapRankOf } from './mapIdentity';   // XMAS-MAPNAME: by the archive a map is built on, never its title
import { variantGameName } from './variants/gameName';   // DAY-PICK: a told variant's name on the game line (display only)
import type { NetClient } from './net/client';
import { orderCellOf, pickSurfaces } from './net/hostageOrder';
import { corpseShownS, DEATH_CLIPS, FLINCH_CLIPS } from './net/deaths';
import { mountHandOf, TURRET_CLIPS } from './net/emplacement';
import type { Rules, ServerEvent, Team } from './net/protocol';
import { bodiesOfStates } from './pushApartPage';
import { NetPage, RESUME_RETRY_JITTER_MS_ADAPTATION, type NetPageDeps } from './netPage';
import { flushedPad } from './padFlush';
import { ownBodyRead, Play, type PlayClips } from './play';
import { actionHands, mountActions } from './matchActions';
import { bombSound, ownBombBody, worldPulse } from './bombPage';
import type { CancelCause } from './actionContext';
import { DoorPage } from './doorPage';
import { DOOR_CLIPS, openDoorClip } from './doors';
import { pushedWindowOf } from './net/flinchReload';
import { GatePage } from './gatePage';
import { CranePage } from './cranePage';
import { mountFirearm, type MatchFirearm } from './matchFirearm';
import { CameraFog, FRONT_END_CAPABILITIES, feedCamera, liftFog, matchSide, mp62FogZero, mp62IndoorsFog, mp62LensFog, setRemoteMap, standOf } from './matchCore';
import { matchNetDeps } from './matchNet';
import { mountExchange, type ExchangeState } from './matchExchange';
import { mountArmory } from './matchArmory';
import type { ArmoryData } from './armoryData';
import { exchangeTaps, mountTip, mountTouch, promptDeviceOf, readsPad, type MatchTouch } from './matchTouch';
import { seatClaimDeviceOf } from './seatClaim';
import { pageSettings, tabSettings, tipStoreOf } from './pageStore';
import { mountFpsReadout, type FpsReadout } from './matchFps';
import { documentFullscreen, toggleFullscreen } from './mobileFullscreen';
import { pressUnlessArmory, unlessArmory } from './armoryGlue';
import { playerLanes, type LaneParts } from './matchLanes';
import { mountSound, silentOut, type MatchAudio } from './matchSound';
import { soundLendRequest } from './snowFootsteps';
import { mountEffects } from './matchEffects';
import { mountThrowables } from './matchThrow';
import { MatchAbort } from './matchAbort';
import { errText, freshCanvasOver, loseWebgl2, noBackendExtra, rendererWithRetry, watchCreationError, watchMatchBackend, type RendererRetryChoice } from './matchNoBackend';   // NO-BACKEND-NOTICE, MATCH-RENDERER-RETRY (#790)
import { mountTaunts, type MatchTaunts, type TauntsState } from './matchTaunts';
import { stickWalk } from './menuStick';
import { mountChat, type ChatState } from './matchChat';
import { mountVoice, type MatchVoice, type VoiceState } from './voice/voiceClient';
import { externalWhispers, mountRoundChat, type RoundQueueLine } from './roundChat';
import { mountRoundTextLine } from './roundTextLine';
import { localStartMenuOptions, StartMenu, startMenuLauncher, type StartMenuOptions, type StartMenuState } from './startMenu';
import type { PlayOptions } from './originalOptions';
import { matchOptions, type MatchOptions } from './matchOptions';
import type { NativeSettings } from './nativeSettings';
import { fireModeInputFor } from './fireModeInput';
import { padButtonsDown } from './weaponExchange';
import { postScriptMessage, refusalLine, roundChatPost, setRoundChatIcons } from './matchMessages';
import { censorIfOn } from './profanityFilter';
import { roundChatIconsFrom } from './roundChatIcons';
import { buildPageWorld, type PageWorld } from './matchWorld';
import type { RenderedSound } from '@s2u/sound';
import type { SoundData } from './soundData';
import type { EffectData } from './effectData';
import { flinchPose, RemotePlayers } from './remotePlayers';
import { mountCharShadow } from './charShadow';
import { ratioTargetOf, shadowRendererOf, type MatchRenderer } from './matchRenderer';
import { MATCH_CANVAS_CLASS, matchExperimentalOf, PICTURE_PS2_CLASS, VIDEO_PICTURE_DEFAULT, type VideoPicture } from './picture';
import { observeSaturation, readSaturation } from './pictureSaturation';   // LATER 1899: the launcher's Saturation (a browser adaptation)
import { effectiveShape, SHAPE_43_CLASS, shapeBox, VIDEO_SHAPE_DEFAULT, type VideoShape } from './shape';
import { detailDistanceFor, detailDistanceKeeper } from './detailDistance';
import { PS2_FRAME } from './renderer';
import { ApplyFrames, hdTextures, rendererUploader } from './hdTexturePack';
import { HdServedPack, lazyHdPackDecoders } from './hdTexturePackServed';
import { pageHdStore } from './hdTexturePackStore';
import { PackApplier, pageTextureChoice, type GxSwitch, type HdSwitch, type TextureChoiceKeeper } from './packs/pagePacks';
import { installPagePackReport } from './packs/packReportPage';   // HD-DIAG (a playtest instrument): the HD pack report
import { matchHudUp, PackApplyOverlay } from './packApplyOverlay';
import { feedPackApplyChip } from './packApplyChip';
import { gxApplyProgress, pageGxPacks, type TexturePackTarget } from './texturePackRuntime';
import { warmMapEffects } from './matchWarm';
import { firstFrameHold } from './firstFrameHold';
import { packRevealHold } from './packRevealHold';
import { AdaptiveRatio, deferredRatio, pixelRatioCap, watchViewport, type ViewportWindow } from './matchViewport';
import { renderCapForV2, VIDEO_SCHEMA, videoSettingsKeeper, videoSettingsKeeperV2, type FrameCap, type VideoSettingsV2 } from './videoSettings';
import { frameCapGate } from './frameCap';
import { colourFilter } from './colourFilter';
import { autoAdaptiveOptions, autoResolved, autoSavedAge, autoSavedHow, firstMatchProbe, presetOfRows, snapshotBelowCap } from './autoQuality';
import { readGraphicsDemoted } from './graphicsDemotion';   // RENDER-SCALE-LINE: the report line's demoted renderer
import { pageDeviceClass } from './deviceClass';
import { glowHeld } from './glowHold';
import { GRAPHICS_LOST_LEAVE_LABEL, GRAPHICS_LOST_REJOIN_LABEL, GRAPHICS_LOST_REJOIN_LINES, setGraphicsLostAction } from './graphicsLost';
import { keepSeatOnUnload, releaseSeatKeep } from './seatKeep';
import { applyXboxPs2Effects } from './xboxPs2Effects';
import { pageFrameSampler } from './frameSampler';
import { pageVideoReading } from './perfLine';   // VS-10 F3: the perf report's video reading, taken at the mount
import { beaconMatchBegan, beaconMatchEnded } from './clientErrorBeacon';   // CLIENT_ERROR_BEACON_ADAPTATION: the match's own lifecycle for its reports
import { feedPackDiag, packUploadDiag } from './matchDiag';   // B-48 (b): the HD pack in contextdiag
import { noteLoadClosed, noteLoadReply, noteLoadStage, pageMatchDiag } from './matchDiagPage';   // XBOX-DIAG: the loss's ring and the match's input, on the beacon; XBOX-790-LOADDIAG: the load's stages
import { hidePadHint, PadHint, showPadHint } from './padHint';   // XBOX-PAD-HINT: the Xbox browser's browsing controls named
import { setInputPhase } from './inputSources';
import { loadPhaseReached } from './loadMarks';
import { wantsTouchControls } from './touch';
import { resolveRules } from './rules';
import { ScoreboardKeys } from './scoreboardKeys';
import { StartMenuKeys } from './startMenuKeys';
import { damagePanelFrame } from './damagePanel';
import { GamePad } from './setupPad';
import { controllerAutoStepUp } from './startupSettings';
import { StanceButton } from './stanceButton';
import { FrameTime } from './frameTime';
import { bodyForTeam, OwnBody } from './teamBody';
import { animSetOf } from './locomotion';
import { THROW_CLIPS } from './throwPose';
import { TRAVERSAL_CLIPS } from './traversal';
import { TraversalPage } from './traversalPage';
import { craneScene } from './craneHook';
import { drawnTurretParts, placementView } from './turretHook';
import { withVictoryClips } from './victoryData';
import { probeLiftOf, WalkMode } from './walk';
import { WEAPON_CLIPS } from './weaponPose';
import type { SourceRequest, ViewerRequest, ViewerResponse } from './worker';
import { buildWorld, type WorldView } from './world';
import { markLoad } from './loadMarks';
import { noteXboxMemory, noteXboxWorkerReply } from './xboxMemoryTrace';
import { mouseSite } from './mouseTesting';

/**
 * ONL-18c (web research 166 §8): the match's world in the front end's page. `LobbyMatch` (ONL-18) hands the lobby's
 * open client to its `start` port once the loading screen's hold lets go; this module is that port's match, mounted
 * into an element the caller gives -- the map viewer's world built from the mission's archive (`missionMapPath`), the
 * walk, the own and the others' bodies, the HUD with its scoreboard and round screens, the pad, and a `NetPage` on the
 * **same** client (`NetPageDeps.game.adopt`, research 166 §1; the session's hold and the pinned URL as ONL-18 and
 * HARD-SEAT left them). It reads no page markup: `/testroom`'s module (`./main`) reads its own when it loads (`#view`,
 * `#mode`, `#loading`, `#mp-name`, `#tw-weapons` ...), so the front end could not import it -- and must not (OT.R12:
 * the front end's bundle stays free of `./main`; the front end loads this module with `import()` at the match's load).
 *
 * ONE-WIRE (web research 222): the match's wiring is `/testroom`'s own, not a copy -- both pages mount the same parts:
 * `./matchCore` (the capabilities switch, the side, the kit on the map, the fog, the stand, the camera's lanes),
 * `./matchFirearm` (the firearm), `./matchNet` (the `NetPage` deps), `./matchLanes` (the pad's game lanes), `./matchSound`
 * (the sound, MATCH-SOUND: on the match's own `GameAudio` over the menus' context, research 222 §7), `./matchThrow` (the
 * throwables, the launcher and the R2 inventory, MATCH-THROW: research 222 §8), `./matchActions` (sprint 27's action part
 * with the doors and the traversal it picks among, ACT-1: research 250). What this page
 * mounts is its switch, `FRONT_END_CAPABILITIES`; the parts it does not are `MATCH_MOUNT_PARTS_PLACEHOLDER`'s, each
 * mounted here by turning its switch on and handing its part.
 */

/**
 * MATCH_MOUNT_PARTS_PLACEHOLDER: the parts of the match the front end's page mounts (ONL-18c, ONL-18d) -- the world, the
 * walk on the pad, the own body and the others' (their clips), the HUD (the clock, the messages, the scoreboard held on
 * SELECT, the round's banners and end screens, the compass and the stance), the match on the lobby's client, and the
 * firearm with its reticle and its effects (one wiring with `/testroom`'s since ONE-WIRE, research 222), and since
 * MATCH-SOUND the sound with the round's streamed cues (`./matchSound`, research 222 §7), since MATCH-THROW the
 * throwables, the launcher and the R2 inventory that takes them up (`./matchThrow`, research 222 §8: a round mode's round
 * flown here too), and since ACT-1 (ruling ACT.R1, research 250) the doors, sprint 27's actions (`./matchActions`: the
 * switches, the bomb, the turrets) and the traversal (ladders, climbs, the peek, the water), and since ACT-5 the hostages'
 * orders and marks (HX-4a/HX-5, research 239 s7, 250 s6; ruling ACT.R5: unreachable from the lobby until Desert Glory is
 * listed, ruling ACT.R6), and since TAUNTS the Chat menu's taunts (`./matchTaunts`, research 301), and since PAR-1 WEAPON
 * EXCHANGE and the dead's prompt (`./matchExchange`, research 253). Since PAR-4 the world drops (`./drops`) and the action part's pickup on them (H120).
 * Since SVC-20b-page the voice client (`./voice/voiceClient`, research 226 §3). Since PAR-2 (OT.R43) the seat ARMORY
 * (`./matchArmory`: `/testroom`'s part), mounted and dormant: the original's ARMORY on this path is the lobby's
 * (`./lobbyArmory`; research 222 §5), so no hello of this page asks the room for a held seat.
 * Since PAR-5 the touch layer (`./matchTouch`: `/testroom`'s part, on a real touch device; research 222 §11).
 * Not mounted yet (`FRONT_END_CAPABILITIES`' parts that are off): the tactical map. The original's match has every one
 * (research 166 §8); the evidence that settles it is each part mounted here and a two-page browser run.
 * [placeholder]
 */
export const MATCH_MOUNT_PARTS_PLACEHOLDER = 'world, walk, bodies, HUD, the match, the firearm and its effects, the sound, the throwables, the launcher and the R2 inventory, the doors, the actions (the switches, the bomb, the turrets), the traversal, the hostages (unreachable from the lobby until Desert Glory is listed: ACT.R6) and the Chat menu taunts, its tactical orders and messages, the voice client, and WEAPON EXCHANGE (exchange), and since PAR-6 the character shadow, and since PAR-4 the world drops and their pickup, and since PAR-2 the seat armory (mounted, dormant: on this path the original ARMORY is the lobby one), and since PAR-5 the touch layer (touch); tactical map not yet' as const;

/** The window the match runs its frames and listens on (the page's; the tests' fake). */
export interface MatchWindow {
  requestAnimationFrame(cb: FrameRequestCallback): number;
  cancelAnimationFrame(id: number): void;
  addEventListener(type: string, fn: EventListener): void;
  removeEventListener(type: string, fn: EventListener): void;
  navigator?: PadSource;
  /** PAR-12: the phone browser bar's resizes (`./matchViewport` `watchViewport`); absent on the tests' fakes. */
  visualViewport?: ViewportWindow['visualViewport'];
  /** CPS H9: the page's query, for the dev panel's gate on the hook's `renderStats` (`?devmode`); absent, the gate is shut. */
  location?: { readonly search: string };
}

/** What the match draws with: since PAR-6 the contract is `./matchRenderer`'s (web research 255 s1), re-exported here. */
export type { MatchRenderer } from './matchRenderer';

/** The mission's world and the play clips, decoded while the loading screen showed (`matchLoader`). */
export interface MatchAssets {
  map: LoadedMap;
  clips: PlayClips | null;
  /** The map's effect data (`./worker`'s `effects`: the rounds' runs, the marks, the scope lenses); absent, none (ONL-18d). */
  effects?: EffectData | null;
  /** The map's sound data and its rendered loops (`./worker`'s `sound` and `soundLoops`); absent, none (MATCH-SOUND). */
  sound?: { data: SoundData; loops: readonly { name: string; sound: RenderedSound }[] } | null;
}

export interface MatchMountOptions {
  /** Browser adaptation: constructor-injected normal input, accepted only on an actual private loopback client. */
  normalInput?: ForgePlayPort;
  /**
   * OT.R114 (RB.R4; a browser adaptation, the Forge's owner (crispy, OT.R112), 2026-11-16: "implement the same keys as the test room in forge"):
   * the page whose keyboard and mouse this match reads -- the Forge's Play passes `'forge'`. Each key and click asks
   * `./kbmScope` `kbmAllowed(page, the client's URL)`, so only an offline match (the private loopback) reads them; an
   * online room's never does. Unset (the lobby's matches): controller only, as before (OT.R29).
   */
  kbm?: KbmPage;
  /**
   * FG-24 (the forge's day/night slider, FG.R18; an adaptation, no original): the match's brighten (`./lighting`
   * `Lighting.brighten`, the uniform over every material). Unset -- every caller but the forge's Play -- the match lights
   * as it always has (`DEFAULT_LIGHTING`); the game's own lighting is untouched.
   */
  brighten?: number;
  /** Opt-in Forge browser adaptation. Unset, every ordinary match keeps the original renderer. */
  forgeLighting?: ForgeLightingOptions;
  /**
   * The mount is the Forge's (its Play and its lobby's match, `./forge/match`; an adaptation, no original). Its clear under
   * a disabled fog keeps the ELF default grey (`liftFog` not opted in), as the Forge's editor shows it -- with its lighting
   * "Original" (no `forgeLighting`) too, where it takes `liftFog`'s path. Unset, the match page's clear follows the fog
   * colour whatever the enable (research 456 s6).
   */
  forgeMount?: boolean;
  /**
   * FG-51 (a forge adaptation, no original): the layout's own mode name (`Demolition`, ...) when the layout names a
   * game type. Unset -- every match but that forge layout -- the map's rank (`rankOf`), as before.
   */
  gameMode?: string;
  /**
   * LATER 456 (a forge adaptation, no original -- the original has no content props; H336): the caller's own objects
   * drawn with the world -- the Forge's Play with FORGE_PLAY_CONTENT_PROPS_ADAPTATION on (`./forge/page`), its content
   * props at their placements -- on the scene right after the world, off it with the match. The caller owns them (built
   * and disposed by it). Unset -- every match but the Forge's Play -- the scene is as before.
   */
  extraWorld?: Object3D;
  /** The lobby's open client (`GameLobbyHandOff.client`), the session held by it. */
  client: NetClient;
  /** The lobby's events so far, the welcome first (`LobbyMatch`'s). */
  events: readonly ServerEvent[];
  /** The hand-off: the game's id, the ticket and the pinned URL a drop reopens (`NetPageDeps.game`), or a placed game's door and token (SA-6b). */
  handOff: GameLobbyHandOff;
  /** connect's `lobby.socketHolds` (research 157 §6): told at the match's drops, re-welcomes and close. */
  holds(held: boolean): void;
  /** The mission's world; null (a failed load) is a match with no world drawn, its client still listened to. */
  assets: Promise<MatchAssets | null>;
  /** The renderer over the match's canvas; absent, `./renderer`'s (WebGPU, else WebGL2), loaded with the match. */
  renderer?: (canvas: HTMLCanvasElement, choice?: RendererRetryChoice) => Promise<MatchRenderer>;
  /**
   * B206 ML-3 / ML-4 (plan 2026-11-06-mods-loader; product track, ML.R2): the texture pack chosen in MODS, applied to this
   * match's world behind the "Applying pack... n/N" overlay (`./packApplyOverlay`). Absent, the page's: its choice keeper
   * (`./packs/pagePacks` `pageTextureChoice`), the MODS store's HD pack (store only, ML.R4) under the online guard (ML.R13)
   * and the frame budget (ML.R10), the stored GX packs. A test hands its own.
   */
  texturePacks?: { choice?: TextureChoiceKeeper; hd?: () => HdSwitch; gx?: () => GxSwitch<TexturePackTarget> | null };
  /** OT.R79 (`./picture`): VIDEO MODE's picture, drawn and followed while the match runs; absent, MODERN (what the match drew before). */
  picture?: { get(): VideoPicture; observe(f: (picture: VideoPicture) => void): () => void };
  /**
   * VIDEO-SHAPE (`./shape`, a browser adaptation): the canvas's shape under the Modern picture -- fill, 4:3, 4:3 stretched
   * -- drawn and followed while the match runs, as the picture is; absent, fill (what the match drew before).
   */
  shape?: { get(): VideoShape; observe(f: (shape: VideoShape) => void): () => void };
  /** The window; absent, the target's document's. */
  win?: MatchWindow;
  /**
   * `LobbyMatch.blocked` (PR #10's hold): true until the round runs. While it holds, the camera takes no input and the
   * pad is flushed each frame, as `./main`'s `padFrame` does under its `loadingJoin.blocked`; absent, never held.
   */
  blocked?: () => boolean;
  /**
   * MATCH-SOUND (research 222 §7): the match's own audio (`frontEnd.ts` `frontEndMatchSound`: a `GameAudio` on an output
   * over the menus' context), released at the match's release and close; absent, the match is silent.
   */
  audio?: MatchAudio;
  /** TAUNTS (`./matchTaunts`, research 301): the five as the session's MPTAUNTMSG1-5 hold them; absent, the disc's defaults. */
  taunts?: () => readonly (string | null)[];
  /** MESSAGES (`./matchChat`, research 302): the five as the session's MPLOCALSOP1-5 hold them; absent, the disc's defaults. */
  messages?: () => readonly (string | null)[];
  /**
   * OPTIONS (research 302 §4): the pitch sign, the head bob and the fire-mode swap as the session's last `StoreOptions`
   * left them (`./originalOptions` `playOptionsOf`), read each frame; absent, the original's defaults.
   */
  options?: () => PlayOptions;
  /**
   * PAR-3 (research 255 s3): the page's ARMORY read for the mission -- the front end's is the lobby's (`frontEnd.ts`,
   * `keepMissionRead`) -- whose bitmaps hold the round screens' backdrop and panels (`./roundScreens`
   * `handRoundScreenBitmaps`); absent, or null, the screens draw their colour-exact shapes. PAR-2: the same read is the seat
   * ARMORY's data (`./matchArmory` `setData`; a read with no layout opens no screen).
   */
  armory?: Promise<ArmoryData | ArmoryBitmaps | null>;
  /**
   * SVC-19 (research 266 §3.4): another seat's game-session line heard in the match (`NetPageDeps.gameChat`) -- the
   * front end's game lobby's `chatLine`, its panel's (`FUN_002ba9d0` appends with no state test, D:L160135); absent,
   * dropped.
   */
  gameChat?: (event: Extract<ServerEvent, { type: 'chat' }>) => void;
  /**
   * SA-43c Part 2 (research 345 sections 1-2): the room's `system` event heard in the match (`NetPageDeps.systemMessage`)
   * -- the front end's `BriefingRoomChat.systemMessage`, Part 1's routing of `FUN_0030dce0` (in a round the HUD's line);
   * absent, dropped.
   */
  systemMessage?: (event: Extract<ServerEvent, { type: 'system' }>) => void;
  /**
   * SVC-19 (research 266 §3.3): EXTERNAL WHISPERS' global as the session's last `StoreOptions` left it
   * (`OptionGlobals.value('EnableExternalWhispers')`, `DAT_003de620`); absent or undefined, its initial 1 (`./roundChat`).
   */
  externalWhispers?: () => number | undefined;
  /**
   * KEYBOARD-WHISPER (OT.R48; research 266 §3.9): the round's USB-keyboard text line (`./roundTextLine`) -- `online()`,
   * the round online with `ComeFromLan` 0 (`FUN_001f7ff0` D:L56828-56830: the front end's session's valve), and
   * `whisper(message, name)`, the lobby server's (`FUN_002f4860`: the session's `BriefingRoomChat.mediusChat`); absent,
   * no line.
   */
  textLine?: { online(): boolean; whisper(message: string, name: string): void };
  /** ONL-19 (research 269 §5): the session's UI variables and valves, GAME DETAILS' source (`./scoreboard` `sessionGameDetails`); absent, the LAN fill. */
  gameVars?: { uiVar(name: string): string | null; valve(name: string): number | null };
  /**
   * MATCH-01 (research 266 §8): the START menu's options -- the session's globals and valve registry
   * (`./startMenu` `sessionStartMenuOptions`); absent, the menu's own store (its INVERT PITCH and FIREMODE then reach nothing).
   */
  startMenuOptions?: StartMenuOptions;
  /** MLS.R1/R7 browser adaptation: isolated native Options over this match, sharing the front end's live state. */
  settings?: NativeSettings;
  /**
   * BLACK-GAP (`./loadingHold` `LOADING_UNTIL_FIRST_FRAME_ADAPTATION`, a browser adaptation): told once, when the world
   * has been drawn -- the mission's assets in (placed, or a failed load settled), the scene's warm (`ViewerRenderer.warm`'s
   * compile jobs) settled where the renderer has one, a frame rendered after that, and the next frame begun (the first
   * render's own synchronous compiles and its present behind it); absent, nothing told.
   */
  firstFrame?: () => void;
}

/** The mounted match (`LobbyMatch`'s handle), its canvas and its `NetPage` once the world is in. */
export interface MountedMatch extends MatchHandle {
  readonly canvas: HTMLCanvasElement;
  net(): NetPage | null;
  ended(): number | null;
  /**
   * SVC-19 (research 266 §3.3): the round's drain of the lobby server's queue (`FUN_001f7ff0` D:L56708-56719): a line
   * the front end's lobby chat hands the match while it is up, posted on its HUD's message window as `./roundChat` rules;
   * nothing once the match is gone.
   */
  lobbyLine(line: RoundQueueLine): void;
}

/**
 * IP3 (`LOAD_REPORT_AT_PREPARED_READING`, `./lobbyPrepare` `LOBBY_PREPARE_ADAPTATION`): the mount's options it reads before
 * `join()` -- its stage 1 (`prepareMount`): the world, the renderer, VIDEO MODE's picture, the window, the match's audio,
 * and the forge's own (its brighten, lighting, mode and props). Every other option is the hand-off's (`MatchAttachOptions`).
 */
export const MATCH_STAGE_KEYS = ['assets', 'renderer', 'picture', 'shape', 'win', 'brighten', 'forgeLighting', 'forgeMount', 'gameMode', 'extraWorld', 'audio', 'kbm'] as const;
export type MatchStageKey = typeof MATCH_STAGE_KEYS[number];

/** IP3: what the mount's stage 1 is given (`prepareMount`): the stage's options, and what only a prepare names. */
export interface MatchStageOne extends Pick<MatchMountOptions, MatchStageKey> {
  /**
   * The seat's side before the hand-off's client is handed on (MENU-SIDE: the body and the default kit `place` puts on):
   * the game lobby's own client's team (`./gameLobbyHost` `GameSocketHost.link`, the client the hand-off hands on; a
   * SWITCH TEAMS re-seats it in the bridge's view, `NetClient`'s `gameLobby`); absent or null, the SEAL's (`matchSide`).
   * At attach the hand-off's client is the side's source, as before.
   */
  side?: () => Team | null;
  /** The canvas hidden (`visibility`, laid out as shown) until attach: a prepare's, drawn under the menus. */
  hidden?: boolean;
  /**
   * Told once: true when the world is drawn as the mount's own BLACK-GAP gate has it (the assets placed, the scene's warm
   * settled, two frames rendered: what `firstFrame` means), false when the mount cannot get there (its renderer would
   * not come, or it was let go first).
   */
  prepared?: (ok: boolean) => void;
}

/** IP3: the hand-off's options, given at attach (`PreparedMount.attach`): every option stage 1 does not read. */
export type MatchAttachOptions = Omit<MatchMountOptions, MatchStageKey>;

/**
 * IP3: the mount stopped before `join()` (`prepareMount`): built, placed, warmed and drawn on a hidden canvas, inert to the
 * player and the room until `attach` -- nothing audible, no input, no net, no HUD, its frames stopped once drawn.
 */
export interface PreparedMount {
  readonly canvas: HTMLCanvasElement;
  /** The side source read again (5d's ruling (a)): a changed side re-runs the seat's own lines, warming only what they add. */
  reseat(): void;
  /** Stage 2: the hand-off's options in, the canvas shown, the input bound and `join()` run -- nothing of stage 1 again. */
  attach(target: HTMLElement, o: MatchAttachOptions): MountedMatch;
  /** Let go before attach: the mount's own teardown (the one `close` runs). Nothing once attached: the match owns it. */
  drop(): void;
}

/**
 * The browser spec's window hook on the front end's match (note 168's `e2e/twoPagesMatch.spec.ts`), a development
 * build's only (`import.meta.env.DEV`, which every `vite build` drops): what the page's match sees and a way to face
 * another player before a round. A playtest instrument, a browser adaptation: it changes nothing of the game.
 */
export const MATCH_WINDOW_HOOK: string = import.meta.env.DEV ? '__frontEndMatch' : '';   // folded away by every build: `test/build_keyboard.test.ts` scans for it

/**
 * LATER 568's probe (`e2e/later568Mp51Visibility.spec.ts`; a browser adaptation, a read-only playtest instrument that
 * changes nothing of the game): the region gate as the page last framed it (`./regionCull`, LATER 415 / 489) -- whether
 * it is framed now (`matchMount`'s frame: a match and the walk's grid), the camera's masks, the viewer's feet and eye
 * and the region words of the floors under them, and per drawn body: a CPU or not, alive, its group visible, its meshes
 * on render layer 0 (`RemotePlayers.applyZoneGate`), its zone, the gate's verdict, its feet and its floor's region word
 * (`NO_REGION` with none, as `RegionCull.frame` steps it).
 */
export interface ZoneGateProbe {
  framed: boolean;
  floor: number; eyeRegion: number; mask: number;
  viewed: [number, number, number] | null; viewedRegion: number | null;
  eye: [number, number, number] | null; eyeUnder: number | null;
  spectator: boolean;
  bodies: {
    id: number; bot: boolean; alive: boolean | null; visible: boolean; meshes: number; onLayer0: number;
    zone: number; drawn: boolean; feet: [number, number, number] | null; region: number | null;
  }[];
}

export interface MatchWindowHook {
  team(): string | null;
  /** MENU-SIDE: the side the match plays the page as (`./matchCore` `matchSide`): its body's and its kit's. */
  side(): Side;
  /** MENU-SIDE: the kit on the page's own body (`PlayerLoadout.loadout`: the room's spawn's, five item ids). */
  kit(): number[];
  /** MENU-SIDE: the page's own body: the side whose bodies on the map hold it (null: none on, or none of a side), its model. */
  body(): { side: Side | null; model: string | null };
  /** MENU-SIDE: the map's types' own kits per side (`chartype.rdr` order; `MapArsenal.kits`), empty before the map. */
  kits(): Record<Side, number[][]>;
  /** MENU-SIDE review: another player as this page has it -- the side it holds for it, the side of the body it draws (null: none yet). */
  other(id: number): { team: Side | null; body: Side | null };
  id(): number;
  /** The other players' ids in the page's snapshot. */
  others(): number[];
  /** FBA.R10: actual drawn regional CPU bodies, read-only development evidence. */
  appearances(): ReturnType<RemotePlayers['appearances']>;
  /** The room's events heard since the mount, counted by type (`impact`, `hurt`, `shot` ...). */
  heard(): Record<string, number>;
  /** The look turned onto another player's body (its feet and `aimHeight` up); false when the page has no aim or no body. */
  aimAt(id: number, aimHeight: number): boolean;
  /** The match's audio's stats (`GameAudio.stats`: plays by event and by name, drops, the context's state). */
  audio(): AudioStats;
  /** ACT-1 (research 250 s1): what the HUD draws and its model (`Hud.state`: the compass's objective marks among it). */
  hud(): HudView;
  /** PAR-48c: a test instrument, no game behaviour -- whether the match's renderer has come (the spec waits on the picture first). */
  drawing(): boolean;
  /** TAUNTS (`./matchTaunts`): the Chat menu, the five, the taunts heard. */
  taunts(): TauntsState;
  // ACT-4 (ruling ACT.R4, research 250 s5): the reads the menu-path specs take, each `./hook`'s `ViewerHook` line (`/testroom`'s).
  feet: ViewerHook['feet'];
  setCamera: ViewerHook['setCamera'];
  pose: ViewerHook['pose'];
  floorUnder: ViewerHook['floorUnder'];
  doors: ViewerHook['doors'];
  traversal: ViewerHook['traversal'];
  worldStates: ViewerHook['worldStates'];
  worldActive: ViewerHook['worldActive'];
  /** PB-9b: `/testroom`'s `basePulse()` (`WorldState.basePulse`): the bases' pulse, a development read. */
  basePulse: ViewerHook['basePulse'];
  /** PAR-1: `/testroom`'s `weaponSelect()` less its touch button (`./matchExchange` `state`). */
  weaponSelect(): ExchangeState;
  /** PAR-2: `/testroom`'s `armory()` (`./matchArmory` `state`): its data in, open, its screen, cursor, kits, preview. */
  armory: ViewerHook['armory'];
  /** PAR-2: `/testroom`'s `openArmory()`: opens it as a seat's join does; whether it opened. */
  openArmory: ViewerHook['openArmory'];
  /**
   * FP-1a's FP.R13 spec (a test instrument, no original): the lever gates as the page draws them -- each gate's node,
   * path and slide offset (`GatePage.stats`), the shape the test room's hook gives (`./hook` `gates?`, `./main`).
   */
  gates(): ReturnType<GatePage['stats']>;
  /**
   * FP-1a's FP.R13 spec (a test instrument, no original): each hostage as the room told the page (`NetPage.hostages`:
   * the welcome's `hostages`, each `hostageState`) -- its body id, its name when told, where the page draws its body
   * (`RemotePlayers.feet`) else where told, alive, the AI's top state and its leader as told (`HostageStateWire.ai`,
   * `leader`: 9 follows that seat), and rescued when that state is 0x11.
   */
  escortees(): { id: number; name: string | null; at: number[] | null; alive: boolean; ai: number; leader: number | null; rescued: boolean }[];
  /** `/testroom`'s `weaponSelect().gate.alive` (`NetPage.gate`): a player, alive, not a ghost; no match, true. */
  alive(): boolean;
  /** `/testroom`'s `net().waiting` (`NetPage.waitingRoom`): a player in a room no round has started in; no match, true. */
  waiting(): boolean;
  /** B138's instrument: every term of the page's respawn ready (`NetPage.respawnTerms`); null with no match. */
  respawnTerms(): Record<string, unknown> | null;
  /** TACTICAL ORDERS and MESSAGES (`./matchChat`): the five messages, the communications heard. */
  chat(): ChatState;
  /** SVC-20b-page (`./voice/voiceClient`): the frames sent and heard, the speaker, the floor's holder, the tone, the headset. */
  voice(): VoiceState;
  /** MATCH-01 / MATCH-02 (`./startMenu`): the START menu and its confirm, the labels as drawn -- a test aid, read only. */
  startMenu(): StartMenuState & { labels: string[] };
  settings(): ReturnType<NativeSettings['state']> | null;
  /** GM-09: the Settings overlay's frame as its canvas shows it (`NativeSettings.readFrame`), null while closed -- a test aid. */
  settingsFrame(): ReturnType<NativeSettings['readFrame']>;
  /** OPTIONS (research 302 §4): what the match applies of the stored options this frame. */
  options(): PlayOptions & { pitchInverted: boolean; bob: boolean };
  /** PB.R2's goldens: `./main`'s `ownBody()` -- the own body as drawn (`./play` `ownBodyRead`), a development instrument. */
  ownBody: ViewerHook['ownBody'];
  // ACT-2 (research 215 s7, 250 s3): `./main`'s two turret reads (`./turretHook`), the MP51 spec's.
  turrets: NonNullable<ViewerHook['turrets']>;
  turretParts: NonNullable<ViewerHook['turretParts']>;
  /** LATER 568's probe: the region gate's state and each body's drawing (`ZoneGateProbe`; a browser adaptation, read only). */
  zoneGate(): ZoneGateProbe;
  /**
   * CPS H9 (product track, a dev instrument; `./renderStats`, PRF-4): the match's renderer's `renderer.info` counts as
   * `/testroom`'s `renderStats()` reads its own -- one renderer, `match` (the world, the HUD and the armory preview all
   * draw on it); null until the renderer has come. Only under the dev panel's gate (a development build with
   * `?devmode`), absent otherwise and from every `vite build` (`test/renderStats.test.ts`, `test/matchMount.test.ts`).
   */
  renderStats?(): RenderStats | null;
  /**
   * CPS H9 (product track, a dev instrument; `./charShadow` `CharacterShadow.stats`): the own shadow's full draws and idle
   * skips since the mount, monotonic. CPS H9, 2026-11-03T01:58Z: calls 0 between frames; charShadow 0.15% with the skip
   * in (the seat walking and firing). Under the same gate as `renderStats`, absent otherwise and from every `vite build`.
   */
  shadowStats?(): { drawn: number; skipped: number };
  /**
   * CPS cell-alive (product track, a dev instrument), 2026-11-03: the seat's state for the live perf cell -- `alive` a
   * player walking and not dead (`./hostages`' `self` reading, its spectator excluded), `dead` (`walk.isDead()`),
   * `spectator` (no client yet, or its role not `player`) and the walk's mode. Window 2 (07:34-08:03Z): the seat dead or
   * spectating most of the window in several runs. Under the same gate as `renderStats`, absent otherwise and from every
   * `vite build`.
   */
  seatState?(): { alive: boolean; dead: boolean; spectator: boolean; mode: string };
  /**
   * CPS GPU time (product track, a dev-only instrument; `./gpuStats`): the last resolved frame's GPU ms (its render
   * passes', its compute passes') from three's timestamp queries, null until one resolves or when the adapter has no
   * timer (WebGPU without `timestamp-query`, WebGL2 without `EXT_disjoint_timer_query_webgl2`) or the page did not ask
   * (`&gputime`). Under the same gate as `renderStats`, absent otherwise and from every `vite build`.
   */
  gpuStats?(): GpuStats | null;
}

/** The play clips the match asks of the worker: `./main`'s list (its `askPlay`; ACT-2: the turret anim set's, MAP-10b). */
const MATCH_CLIPS = [...PLAY_CLIPS, ...WEAPON_CLIPS, ...TRAVERSAL_CLIPS, ...THROW_CLIPS, ...DEATH_CLIPS, ...FLINCH_CLIPS, ...DOOR_CLIPS, ...BINOCULAR_CLIPS, ...TURRET_CLIPS];

/** The map's stem, as the room names it (`RUN/MP2.ZDB` -> `MP2`). */
function stemOf(path: string): string { return path.replace(/^.*\//, '').replace(/\.ZDB$/i, '').toUpperCase(); }

/** `./renderer`'s renderer (WebGPU, else WebGL2) over a canvas, loaded with the match (the mount's and the loader's default). */
/**
 * VS-6 (VS.R4, a browser adaptation, product track): the video keeper's next-match rows (antialias, graphics, power
 * preference) read when the mount makes its renderer, so a change saved in the lobby applies at the next match and
 * never to a running one, with no reload. `?renderer=` still wins (`readGraphicsBackend`'s order: the address, the
 * saved choice, Automatic); a saved Xbox pick, which the keeper reads as Automatic, stays the Xbox preset here
 * (WebGL2, antialias off) until VS-7's class takes it.
 */
export function matchRendererChoice(v: Pick<VideoSettingsV2, 'antialias' | 'graphics' | 'power'>, search: string): { graphics: GraphicsBackendPreference; antialias: boolean; power: VideoSettingsV2['power'] } {
  const backend = readGraphicsBackend(search);
  const graphics = backend === 'xbox' || graphicsBackendOverride(search) !== null ? backend : v.graphics;
  return { graphics, antialias: graphics !== 'xbox' && v.antialias, power: v.power };
}
/** VS-6: the keeper's rows a renderer is made with (`apply: 'nextMatch'`, `./videoSettings`'s schema): a change drops a prepared match. */
const NEXT_MATCH_ROWS = VIDEO_SCHEMA.filter((row) => row.apply === 'nextMatch').map((row) => row.key);
const nextMatchOf = (v: VideoSettingsV2): string => NEXT_MATCH_ROWS.map((k) => String(v[k])).join('|');
/**
 * The match's renderer. CPS GPU time (a dev-only instrument, `./gpuStats`): three's timestamps asked only in a development
 * build under the dev tools switch and `&gputime`, on the canvas's own window's query.
 */
/** VS-6 review F2: the mount that last applied Texture filtering to the page's sampling; only its teardown clears it. */
let anisotropyHolder: object | null = null;
const pageRenderer = (c: HTMLCanvasElement, force?: RendererRetryChoice): Promise<MatchRenderer> => {
  const win: { location?: { readonly search: string } } = c.ownerDocument.defaultView ?? {};
  const search = win.location?.search ?? '';
  // VS-6: read now, at the mount; MATCH-RENDERER-RETRY B: the retry's WebGL2 and no antialias over it
  const choice = { ...matchRendererChoice(videoSettingsKeeperV2().get(), search), ...(force ?? {}) };
  return import('./renderer').then((r) => r.createRenderer(c, { ...choice, trackTimestamp: import.meta.env.DEV && gpuTimeAsked(search) }));
};
/** The match's own canvas's placement (the design system owns colour and type): over the whole window. */
function placeMatchCanvas(canvas: HTMLCanvasElement): void {
  canvas.style.position = 'fixed';
  canvas.style.inset = '0';
  canvas.style.left = 'var(--tw-l, 0px)';
  canvas.style.top = 'var(--tw-t, 0px)';
  canvas.style.width = 'calc(100vw - var(--tw-l, 0px) - var(--tw-r, 0px))';
  canvas.style.height = 'var(--mobile-picture-height, calc(100dvh - var(--tw-t, 0px) - var(--tw-b, 0px)))';
  canvas.style.zIndex = '1000';
}
/**
 * Mounts the match into `target` (an element it appends its canvas to, or the canvas itself) on the lobby's client.
 * Nothing is read from the document but `target`'s own: every element the match needs it makes or is given.
 */
/** The game's own projection, framebuffer-wide, when a map names none (`./main`'s `PS2_ASPECT`). */
const PS2_ASPECT = Math.tan(0.6109) / Math.tan(0.4276);
/** The match's lighting from the mount's options (FG-24): `DEFAULT_LIGHTING`, with `brighten` when a caller names one. */
export const matchLighting = (brighten: number | undefined): Lighting => ({ ...DEFAULT_LIGHTING, ...(brighten === undefined ? {} : { brighten }) });

export function mountMatch(target: HTMLElement, o: MatchMountOptions): MountedMatch {
  return prepareMount(target, o).attach(target, o);   // IP3: the mount's two stages, the second at once
}

/**
 * IP3 (`LOAD_REPORT_AT_PREPARED_READING`; `./lobbyPrepare` `LOBBY_PREPARE_ADAPTATION`, 5d's design, 2026-11-02): the mount's
 * stage 1 -- the match's construction, `place`, the renderer, `applyPicture` and the three warms (`warmThrows`,
 * `warmEffects`, `warmShadow`), its frames drawn until its own BLACK-GAP gate holds -- stopped before `join()`.
 * `mountMatch` runs both stages at once; `MatchLoader.prepare` runs this one ahead of the hand-off (on a hidden canvas)
 * and its `mount` the second (`PreparedMount.attach`), so the prepare is the mount's own path, not a sibling of it.
 * Before attach nothing of it reaches the player or the room: no sound data or loops (its audio plays nothing without
 * them), no input bound (the keys, the mouse, the pad, the touch layer), no client heard and no `NetPage`, no HUD shown
 * (the hold stands: `blocked`; no spawn) and its canvas hidden; its frames stop once the gate holds.
 */
export function prepareMount(target: HTMLElement, first: MatchStageOne): PreparedMount {
  /**
   * IP3: the mount's options -- stage 1's from the start, the hand-off's added at attach (one object, so a part made here
   * reads the hand-off's at its call). Until attach the hold stands (`blocked`), as `LobbyMatch.blocked` holds a mount
   * until its round runs.
   */
  const o: MatchStageOne & Partial<MatchAttachOptions> = { ...first, blocked: () => true };
  const doc = target.ownerDocument;
  const win = o.win ?? (doc.defaultView as unknown as MatchWindow);
  /** IP3: the hand-off's attach has run (`attach`): the hand-off's parts are in, the input bound, the client heard. */
  let attached = false;
  const own = target.tagName !== 'CANVAS';
  const canvas = own ? doc.createElement('canvas') : target as HTMLCanvasElement;
  frameCanvas(canvas);   // OPT-11 (research 358): the page's BRIGHTNESS on the match's picture
  canvas.classList.add(MATCH_CANVAS_CLASS);   // OT.R79 / SCREEN POSITION: the match's canvas, found by its class (`./picture`)
  if (own) {
    // Placement only, as the front end's own canvas (the design system owns colour and type): over the whole window.
    placeMatchCanvas(canvas);
    target.append(canvas);
  }
  if (first.hidden) canvas.style.visibility = 'hidden';   // IP3: a prepare's, laid out as shown, not over the menus

  // IP3: the hand-off's parts -- made at attach (`attachTo`: they adopt the lobby's talk input, read the hand-off's options
  // at their making, or bind the input and build the touch layer) and used here from then; nothing reaches them before.
  let normalInput: ForgePlayPort | undefined;
  let taunts!: MatchTaunts;
  let startMenu!: StartMenu;
  let voice!: MatchVoice;
  let touch!: MatchTouch;
  let keepClear!: ReturnType<typeof keepClearWatch>;
  let touchTaps!: AbortController;
  let offTip: () => void = () => {};
  let playOptions!: MatchOptions;
  let lanes!: LaneParts;
  let typed: ReturnType<typeof mountRoundTextLine> | null = null;
  let offHeard: () => void = () => {};
  let offRounds: () => void = () => {};              // I-4: the input report's round count -- the firearm's `round` events, let go at teardown (the diagnostic is the page's, shared by mounts)
  const adopt = (p: { normalInput: ForgePlayPort | undefined; taunts: MatchTaunts; startMenu: StartMenu; voice: MatchVoice; touch: MatchTouch; keepClear: ReturnType<typeof keepClearWatch>; touchTaps: AbortController; offTip: () => void; playOptions: MatchOptions; lanes: LaneParts; typed: ReturnType<typeof mountRoundTextLine> | null }): void => {
    ({ normalInput, taunts, startMenu, voice, touch, keepClear, touchTaps, offTip, playOptions, lanes, typed } = p);
  };

  const scene = new Scene();
  freezeSceneMatrix(scene);   // CPS H13: composed once, auto-update off (`./sceneMatrix`; the walk's forced multiplies)
  const forgeLighting = o.forgeLighting ? createForgeLighting() : null;
  /**
   * OT.R114 (RB.R4): the keyboard and the mouse read now -- only once attached, for a page that asked (`kbm`: the
   * Forge's Play), while its client is offline (`kbmAllowed`: the private loopback); asked at each event, never cached.
   */
  const kbmNow = (): boolean => attached && o.kbm !== undefined && kbmAllowed(o.kbm, (net?.client ?? o.client)?.url);
  const fly = new FlyCamera(canvas, {
    onFire: (down) => firearm.trigger(down),                // `./main`'s `onFire: trigger`
    ...(first.kbm !== undefined ? { kbm: kbmNow } : {}),   // the test room's `kbm: testroomKbm`, for the page that asked
  });
  fly.setInputSuspended(true);                          // IP3: no input before attach (each frame's `padFrame` from then)
  const walk = new WalkMode(fly);
  // ACT-1 (research 250 s1): `./main`'s traversal (research 86, `./traversalPage`) -- the ladder, the climb, the peek and the
  // water on the walk; the slide's loop and landing on the match's audio (`sound`, read at a call). No `bindKeys` or
  // `keysOpen`: the keyboard's X, Q and E are `/testroom`'s (OT.R29).
  const traversal = new TraversalPage(walk, {
    slide: (at) => { sound.ladderSlide(at); },   // PAR-89 (research 305 s3): `./main`'s -- the slide's loop; OBF-7: let go under the round screens
    land: (speed, at) => { sound.ladderLand(speed, at); },
  });
  const hud = new Hud();
  let hudEditor: ReturnType<typeof mountHudEditor> | undefined;
  const startKeys = new StartMenuKeys(() => !gone && attached && !!net?.gate().inMatch && !o.blocked?.() && !o.settings?.isOpen()
    && !armory.isOpen() && !exchange.isOpen() && !throws.inventory.isOpen() && !taunts.isOpen() && !gamePad.input.typing(),
    () => !!net?.voteTakesEscape(), doc);
  const scoreboardKeys = new ScoreboardKeys(() => walk.mode() === 'walk' && !armory.isOpen());   // PAR-2: `./main`'s gate
  // The others' footfalls (`./matchSound`), and since PAR-8 their footprints (`./matchEffects`, research 257 s1).
  const remote = new RemotePlayers(scene, (id, step, feet, yaw) => { matchEffects.footfall(id, step, feet, yaw); });
  /** LATER 415: the camera's region masks and the bodies' zones, for the teammates' tags (`./regionCull`). */
  const regionCull = new RegionCull();
  // ACT-1: `./main`'s doors (`./doorPage`, research 92): the room's swings followed off the lobby's client, the leaf drawn by
  // the view and heard on the match's audio; the action on the door under the reticle asked of the room.
  const doors = new DoorPage({
    grid: () => walk.grid(),
    feet: () => walk.feet(),
    aim: () => walk.fireAim(),
    sound: (name, at, volume) => { sound.audio.play(name, at, 'play', volume); },   // the command's flag-0x10 volume
    // The leaf drawn moved, and the world told: a scene sound at a node under it plays where it stands now (SCENE_SOUND_PLACE_READING).
    move: (path, delta) => { view?.moveNode(path, delta); world?.world.nodeMoved(path, delta); },
    net: () => (net && net.client.state === 'open' ? net.client : null),
    press: () => traversal.actionPress(),          // LATER 362: the action button's chased press, the kick's pick
    // DOORS (research 92 section 2): `./main`'s own-press clip, line for line, on the mount's clips.
    pushClip: (type) => {
      const clip = openDoorClip(type, firearm.item() === 'pistol');   // LATER 362b F4: the kick's pistol pair
      if (!clip) return;
      const at = performance.now();
      // The door-open body hold (research 92 section 2): `clip` holds the body while the window is on top (`./walk` `pushedTop`).
      const start = walk.nextCommand();
      walk.setFlinchPose(() => flinchPose(clip, (performance.now() - at) / 1000, remote.playClips()), pushedWindowOf(start, clip, remote.playClips()), { reloadGate: false, pushed: true, clip });
      walk.cameraFlinchHeard?.(clip, true);   // CAMERA-ROOT: the push on the camera's root too
    },
  });
  // MAP-07: `./main`'s gates (`./gatePage`). The lever is the switch's action; the slide is the room's, drawn here.
  const gates = new GatePage({
    move: (path, delta) => { view?.moveNode(path, delta); },
    net: () => (net && net.client.state === 'open' ? net.client : null),
  });
  /** Chain Reaction's hooks (`./cranePage`, research 176 §9): `./main`'s, on the lobby's client. */
  const cranes = new CranePage({
    move: (path, delta) => { view?.moveNode(path, delta); },
    spin: (path, angle) => { view?.spinLocalX(path, angle); },
    active: (path, on) => { view?.setNodeActive(path, on); },
    net: () => (net && net.client.state === 'open' ? net.client : null),
    // The presentation run tests crane_vN and writes nothing (PF.R26). The snapshot's valve is what it should see.
    valve: (name, v) => { world?.world.setValve(name, v); },
    nodeMoved: (path, delta) => { world?.world.nodeMoved(path, delta); },   // LATER 2025 (2) / 895: a held sound follows the hook
  });
  /**
   * ACT-5 (ruling ACT.R5; research 239 s7.1, 250 s6): the hostages' part, `./main`'s `const hostages = new HostagePage({`
   * line for line (HX-4a) -- the mount's `map` where `./main` reads `loaded`. Unreachable from the lobby until Desert
   * Glory is listed (ruling ACT.R6): the lobby's maps have no hostages, so it offers nothing there.
   */
  const hostages = new HostagePage({
    self: () => {
      const c = net?.client, feet = walk.feet();
      return c && feet ? { id: c.id, alive: walk.mode() === 'walk' && !walk.isDead(), spectator: c.role !== 'player', side: c.team ?? 'seal', feet } : null;
    },
    hostages: () => net?.hostages().values() ?? [],
    feet: (id) => remote.feet(id),
    aim: () => walk.fireAim(),
    bodies: (eye, dir, reach) => remote.aimBodies(eye, dir, reach),
    surfaces: (eye, far) => { const g = walk.grid(); return g ? pickSurfaces(g, eye, far, map?.grenade?.defaultMaterial ?? '') : []; },
    cellOf: (feet) => orderCellOf(map?.ai, feet),
    order: (id, cmd) => net?.hostageOrder(id, cmd) ?? false,
  });
  const play = new Play();
  play.followTicks(walk);                              // BODY-SHADE: before the walk's first step
  const loadouts = new PlayerLoadout();
  const lighting: Lighting = matchLighting(o.brighten);
  const fog: FogSettings = { enabled: true, ...fogForExtent(1200), color: [...ELF_DEFAULT_FOGCOL], altitude: null };
  let map: LoadedMap | null = null;
  let view: WorldView | null = null;
  /**
   * PAR-4 (research 234 s5, s6; `./main`'s PF-34 line): the room's dropped weapons and bundles on the page -- the world
   * drops' part, its models the held weapons' (`WorldView.held`) off the map's kit table.
   */
  const drops = new WorldDrops(dropModels(scene, () => loadouts.tables(), (m, item, own) => dropCopy(view?.held(m) ?? null, item, own ? loadouts.loadout() : null), () => pickupKitOf(loadouts.loadout(), loadouts.tables(), (s) => firearm.heldRounds()[s]?.rounds ?? 0, throws.grenade.stats().leftByItem, throws.grenade.stats().equipmentSlots), (item) => { const h = heldOfItem(item); if (h) play.dropHeld(h); }));   // NU-5 L1: the kit for the launcher's offer; OBF-15: the own death's drop off the own body; LATER 2271: the copy off the own shadow (`dropCopy`)
  /** MATCH-GAPS: the page's world (`./matchWorld`, /testroom's `pageWorld`): C4's targets, the scene programs, the room's followed. */
  let world: PageWorld | null = null;
  let clips: PlayClips | null = null;
  let net: NetPage | null = null;
  walk.bodiesSource = () => { const n = net; return bodiesOfStates(n?.client.bodies(), undefined, n ? { self: n.client.id, leaderOf: (id) => n.hostages().get(id)?.leader } : undefined); };   // LATER 711, HOSTAGE-SOLID: as `./main`'s
  /**
   * PAR-94 B2 (research 322 §4.1 B2, D2): the room has spawned this page's seat this match -- its own `spawn` heard
   * (`NetPage`'s `case 'spawn'` -> the deps' `respawned`, the hand-off's replayed events included). Until then the frame
   * draws neither the HUD nor the reticle: the original's HUD update runs only under the camera's actor (`FUN_001f7ff0`
   * D:L56631), and the default kit `place` hangs is no kit the room gave. A death keeps it (today's HUD for the dead).
   */
  let spawned = false;
  let renderer: MatchRenderer | null = null;
  // XBOX-DIAG (`./matchDiag`): the ring's source -- three's `renderer.info` read, never copied; off outside a match.
  const matchDiag = pageMatchDiag();
  const padHint = new PadHint();                       // XBOX-PAD-HINT: no pad for 10 s on an Xbox-marked page
  const diagSource = {
    info: () => renderer?.renderer.info,
    scale: () => ratioTargetOf(renderer)?.pixelRatio() ?? null,
    buffer: () => { const c = freshDraw?.canvas ?? canvas; return c ? { w: c.width, h: c.height } : null; },   // MATCH-RENDERER-RETRY: the drawn canvas's
    phase: loadPhaseReached,
    links: () => (renderer as { links?: { total?: number } } | null)?.links?.total ?? null,
    seats: () => remote.ids().length,                  // XBOX-CAUSE-B: the bodies built (players and hostages; review F4)
    room: () => net?.rows.length ?? null,              // XBOX-CAUSE-B: the room's rows, players and spectators
    lastLink: () => (renderer as { links?: { lastAt?: number | null } } | null)?.links?.lastAt ?? null,   // XBOX-CAUSE-B
    drawn: () => firstDrawn,                           // XBOX-CAUSE-B (re-review F1): the match's own first frame, not the load phase
  };
  let endedDialog: number | null = null;
  let gone = false;
  let frameId = 0;
  // The events the client brings between the mount and the match's `NetPage` (the world's build): replayed after the
  // lobby's, so none is lost -- LobbyMatch keeps no more once the match has begun. IP3: heard from the attach, the
  // hand-off's client's (`attachTo`); a prepared match has heard no client before it.
  const pending: ServerEvent[] = [];
  let hear: (() => void) | null = null;

  // The client's own team while the `NetPage` is still being made: its constructor replays the lobby's events (a
  // Terrorist seat's spawn among them) before `net` is set (the ONL-18c review's F1). IP3: before attach, stage 1's side
  // source (`MatchStageOne.side`: the game lobby's own client's team).
  const side = (): Side => matchSide(net, o.client ?? { team: o.side?.() ?? null });
  const ownBody = new OwnBody<BodyView>({
    build: (b) => buildBody(b, map!, lighting),
    // WEBGPU-BLACK (2026-11-05): the held weapons off the old view before it goes (`Play.setWeapon(null)` detaches them), as
    // `./remotePlayers` `remove` does; `follow`'s `hang` and a new map's own hang put them on the new view.
    dispose: (v) => { play.setWeapon(null, []); play.setSidearm(null, []); scene.remove(v.group); v.dispose(); },
    attach: (v, b) => { if (v) scene.add(v.group); play.setBody(v, b); warmShadow(); },   // PAR-6: a new body's shadow programs
    hang: () => firearm.hangKit(true),             // `./main`'s `ownBody.hang`: `hangKit(true)`
    gone: (v) => firearm.clipBodyGone(v.group),    // C93: the replaced body's rooted effects stop with it (BODY_GONE_EFFECTS_PLACEHOLDER)
  });
  // GUARD-ANIM-SET (LATER 1024): the own body's anim set follows its side as the body does -- a Terrorist's walk, jog, crouch
  // idle and dive on the Guard set, and the walker's dive with it (`TraversalPage.setAnimSet`).
  const ownAnimSet = (team: Team | null): void => { const set = animSetOf(team ?? 'seal'); play.setAnimSet(set); traversal.setAnimSet(set); };
  const followTeam = (team: Team | null = side()): void => { if (map) ownBody.follow(bodyForTeam(map, team, loadouts.bodyType(team ?? 'seal'))); ownAnimSet(team); };
  // MATCH-SOUND (research 222 §7): the sound -- `/testroom`'s (`./matchSound`), on the match's own GameAudio.
  const sound = mountSound({
    audio: o.audio?.game ?? new GameAudio(silentOut(), undefined, { inline: false }), walk, fly, loadouts, side,
    ...(o.audio ? {} : { renderer: null }),   // SOUND-WORKER review F5: a mount with no audio of its own mixes nothing off the page
    seat: () => net?.client ?? null, hud, nameOf: (id) => net?.displayNameOf(id) ?? null, others: () => remote,   // research 304, NU-7 W1: a teammate's grenade warning and its line
    screenUp: () => net?.screenUp() ?? false,   // OBF-7: the page's own body not heard under the round screens (ROUND_SCREENS_SILENCE_WALK_READING)
    viewState: () => firearm.zoom.state(),   // B-86: the own step unplaced in first person and the zoom (`./walkSounds`); the firearm is mounted below, read at a step
  });
  play.onEvent(sound.playEvent);                       // the body's footfalls, clip callbacks and landings, heard
  /** The fog on the scene and behind it (`./matchCore` `liftFog`), lifted from the camera's one stored colour (`CameraFog`; MP62-LENS-FOG fold 3). */
  const cameraFog = new CameraFog(fog.color);
  const refreshFog = (): void => {
    if (o.forgeLighting) liftForgeFog(scene, cameraFog.on(fog), lighting, (rgb) => renderer?.setClearColor(rgb), o.forgeLighting.timeOfDay, o.forgeLighting.keepFogColour === true, true);
    else liftFog(scene, cameraFog.on(fog), lighting, (rgb) => renderer?.setClearColor(rgb), o.forgeMount !== true);   // the clear follows the store's colour whatever the enable (research 456 s6); the Forge's keeps grey
  };
  // MATCH-THROW (research 222 §8): the throwables, the launcher and the R2 inventory -- `/testroom`'s (`./matchThrow`),
  // its sounds on the match's audio, its effects the firearm's (read at a call). MATCH-GAPS (research 222 §9): the
  // claymore's refusal on the HUD's message window as the original posts it (`./matchMessages`: 0x65f880, colour 2), and
  // the page's world, whose destructibles are C4's targets (`./matchWorld`: /testroom's `pageWorld`, built at `place`).
  /** PAD-DS3 part 5: the pad's Fire pressure for the throw (`gamePad`'s reader, set once it is made below); null before. */
  let padFirePressure: () => number | null = () => null;
  const throws = mountThrowables({
    firePressure: () => padFirePressure(),
    scene, walk, fly, play, loadouts, view: () => view, map: () => map, net: () => net, firearm: () => firearm,
    audio: sound.audio, refuse: refusalLine(hud), world: () => world?.world ?? null,
    warning: (r) => { sound.grenadeWarning(r); },     // research 304: a teammate's spoken warning
    remoteKit: (owner) => remote.playerKit(owner),     // M203-FIRE-SOUND: another's launch report from its kit (research 94 §C4.5)
    grenadeBodies: () => remote.grenadeBodies(),       // FIX A (LATER 1619): the bodies a hand grenade bounces off
    arcCamera: () => (picture === 'ps2' ? null : fly.camera), pictureRows: () => (freshDraw?.canvas ?? canvas).height,   // the held throw's arc one of 448 rows thick (`./throwArcRow`)
  });
  // `./main`'s open: no stance block runs while the R2 inventory is open (`InventoryMenu.onOpened`, `WalkMode.holdForMenu`).
  throws.inventory.onOpened(() => { stanceButton.reset(); walk.holdForMenu(true); });
  // ONL-18d: the firearm -- the one `/testroom` mounts too (`./matchFirearm`, ONE-WIRE), with the throwables' hands
  // (MATCH-THROW) and, since ACT-1, the action part's turret first (`./main`'s hands, read at a call); its sound
  // `/testroom`'s (MATCH-SOUND).
  const firearm: MatchFirearm = mountFirearm({
    scene, fly, walk, play, remote, hud, loadouts, view: () => view, map: () => map, body: () => ownBody.view(), net: () => net,
    blocked: () => (o.blocked?.() ?? false) || armory.isOpen() || exchange.isOpen() || taunts.isOpen(), refreshFog: (lens) => { if (cameraFog.lens(mp62LensFog(lens, map?.archive ?? '', walk.feet(), regionCull.floor, undefined, !!map?.camera))) refreshFog(); }, sound: sound.firearm,   // LATER 1669: the lens write to the one store, skipped on mp62 under the test (`./matchCore` `mp62LensFog`)
    fogTint: (lens) => { if (cameraFog.setTint(lens)) refreshFog(); },   // an adaptation: the rooms' fog-off grey under the goggles
    fogRoundEnd: () => { if (cameraFog.roundEnd()) refreshFog(); },   // R4P-234 / MP62-LENS-FOG W9: the base, ungated (D4:L159790-159797)
    hands: throws.hands(actionHands(() => acts)),   // PAR-55: the action part's, asked at each call (made after the firearm)
    mountedMuzzle: (id) => acts.turrets.muzzleOf(id),   // ACT-2: `./main`'s MAP-10b -- marks a body mounted (its rounds draw no muzzle flash, R4P-239)
    vibration: () => attached && startMenu.values().vibration,   // CTL-2: VIBRATION (DAT_00650698) as the START menu and the card leave it
    menuOpen: () => attached && (startMenu.isOpen() || (tacMap?.isOpen() ?? false)),   // CTL-2 (the review's F2): FUN_00204a40 stops the motors and the pulse; HS-074: the tactical map's open too (FUN_0020a780); IP3: no menu before attach
  });
  // PAR-8 (research 257 s1): `./main`'s shared effects -- the footprints on sand and snow beside the steps, own and others'.
  const matchEffects = mountEffects({ effects: firearm.effects, walk, sound });
  play.onEvent(matchEffects.playEvent);
  traversal.setEffects(firearm.effects);             // PAR-10 (research 257 s3, 250 s9): `./main`'s -- the water's splash and ripples
  firearm.effects.setCameraIndoors(() => !!map && mp62FogZero(map.archive, walk.feet(), regionCull.floor, undefined, !!map.camera), (indoors) => { if (cameraFog.indoors(mp62IndoorsFog(map?.archive ?? '', indoors, !!map?.camera))) refreshFog(); });   // LATER 1669: r0004's CAMERA_INDOORS on mp62 (0x00294b10) and its colour write (`./matchCore` `mp62IndoorsFog`)
  firearm.effects.setCameraFog((c) => { if ('restore' in c ? cameraFog.restoreParams(!!map && mp62FogZero(map.archive, walk.feet(), regionCull.floor, undefined, !!map.camera)) : cameraFog.command(c.rgb)) refreshFog(); });   // r0004 parity A11: a lens animation's fog colour (research 456 s5)
  remote.setEffects(firearm.effects);                // research 86 s5.4: the others' wakes and splashes on the same effects (`./main`'s)
  // FLASH-GLOW-BODIES (product track, a renderer warm-up): each of the others' bodies compiled at its spawn, the canvas's and
  // the flash glow's render contexts both (`RemotePlayers.setPrepare`), never at a full lobby's first flashbang.
  remote.setPrepare((objects, stale) => { void renderer?.prepare?.(objects, scene, fly.camera, { stale: () => gone || stale() })?.catch(() => { /* a stale warm-up is dropped */ }); });
  // ACT-1 (ruling ACT.R1, research 250 s1): sprint 27's action part (`./matchActions`, ONE-WIRE) -- `./main`'s `mountActions`
  // call with what this page lends it: the doors, the traversal, the throwables' C4, the others' bodies, and the bomb
  // drawn through the match's cues, HUD, bodies, effects and the throwables' world bomb (bomb-floor's Satchel). `drops`
  // since PAR-4 (H120): the world drops' weapon ahead of the feet, the pickup context's; `hostages` is ACT-5's (ruling
  // ACT.R5); the `turret` block ACT-2's (research 250 s3).
  const acts = mountActions({
    walk, fly, doors, traversal, grenade: throws.grenade, remote, play, firearm,   // research 303: the dance's body, its trigger and reload
    net: () => net, map: () => map, view: () => view, world: () => world?.world ?? null,
    craneToggle: (valve) => cranes.toggleLocal(valve),
    gatePress: (action, seq) => gates.press(action, seq), cranePress: (valve, seq) => cranes.press(valve, seq), isCrane: (valve) => cranes.owns(valve),   // P8
    gateLever: (action, read) => gates.present(action, read),   // LATER 307: the lever's handles turned on its action
    bombView: {
      roundAudio: sound.roundAudio, hud, remotePlayers: remote, effects: firearm.effects, worldBomb: throws.grenade.worldBomb(),
      ownBody: ownBombBody(play, throws.throwPose, walk, () => firearm.item() === 'pistol'),   // PB-1: `./main`'s, the own body
      sound: bombSound(sound.audio),                                                             // PB-1: the pickup's .FOOTBOMB
      pulse: worldPulse(() => world?.world ?? null, () => map?.forgeSiteOutlines ?? []),       // PB-9b: `./main`'s, the bases' pulse; the forge's sites' outlines
      valve: (name, v) => { world?.world.setKeptValve(name, v); },                               // the game's `mp_bomb`, for a Forge map script
    },
    win: win as unknown as EventTarget,
    drops: { ahead: () => drops.promptAt(walk.feet(), walk.snapshot()?.yaw ?? 0), candidates: () => drops.holdCandidatesAt(walk.feet(), walk.snapshot()?.yaw ?? 0), second: () => drops.promptAt(walk.feet(), walk.snapshot()?.yaw ?? 0, 2), item: (did) => drops.itemOf(did) },   // LkPaioX5 (c): the second TAKE and the names;   // PAR-34 group 7: `./main`'s   // PAR-4: `./main`'s PF-34 -- the weapon prompt's drop
    // ACT-2: `./main`'s MAP-10b (research 215 s7) -- the mount's sounds on the match's audio, the bodies' hands and the
    // clips their poses time (the lobby client's bodies, as `./main` reads its own client's); the own round drawn.
    turret: {
      sound: (name, at) => { sound.audio.play(name, at, 'play', 1); },
      bodyFeet: (id) => remote.feet(id), clips: () => remote.playClips(),
      // R4P-R2 (L81; the second read): the mount clip by the hand class `+0xf79` (`mountHandOf`, r0004 0x5acbb0 D4:L452444):
      // the firearm slot in the hand, any item over it -- the room's rule, and another body's by its slot alike.
      hand: (id) => (id === net?.client.id ? mountHandOf(walk.hand()) : mountHandOf(net?.client.bodies().find((x) => x.id === id)?.slot === 1 ? 1 : 0)),
      // R4P-R2 review 2 F1: this page's own kit, read at its take and kept on the mount (the room's `mountKept`).
      kit: () => { const l = loadouts.loadout(), w = walk.hand(); return { kept: throws.grenade.equipped() ? 'item' : w === 1 ? 'secondary' : 'primary', hasPrimary: firearmSlotPresent(l, 0), hasSecondary: firearmSlotPresent(l, 1) }; },
      round: (record, from, dir, frame, count) => firearm.turretRound(record, from, dir, frame, count),
    },
    launcherUp: () => throws.rocket.up(),   // C62: the hand
    hostages,                                        // HX-4a: the hostages' orders (research 239 s7)
  });
  walk.setMountPose(() => acts.turrets.ownPose());   // ACT-2: `./main`'s MAP-10b -- the turret anim set's clips on the bodies
  remote.setMountPose((id) => acts.turrets.turretPose(id));
  acts.turrets.setSpread(() => firearm.turretCone());   // TURRET-CONE P2: `./main`'s -- the rounds roll on the turret's cone
  // TAUNTS (research 301): the Chat menu's taunts -- `/testroom`'s (`./matchTaunts`), the five the session's (`taunts`);
  // its TACTICAL ORDERS and MESSAGES (research 302, `./matchChat`), the five messages the session's (`messages`).
  const chat = mountChat({
    net: () => net, hud, audio: sound.audio, messages: () => o.messages?.() ?? [], side, character: (s) => loadouts.type(s),
    voice: () => voice,   // MATCH-05 (note 227 §2.4): RADIO and TEAMMATES' rows through the voice client, mounted below
  });
  const matchAbort = new MatchAbort();
  // MATCH-01 (research 266 §8): the in-round START menu's rows' captions, the map's HudCLOC (the menu made at attach).
  let menuCaptions: Record<string, string> | null = null;
  // cq41E0VR (browser adaptations, product track; the controller 5d's call, logged for the owner): the START menu's
  // FULLSCREEN row on the shared helper (`./mobileFullscreen`), and the SHOW FPS readout (`./matchFps`, off by default, kept
  // on the page's settings path) on the frame time PAR-12 smooths (`adaptiveRatio`, below) -- since WM-LAUNCHER (WM.R7)
  // toggled from the native VIDEO OPTIONS only, no longer a START menu row. A refused request (no user activation, as
  // from a pad; a frame without the permission) shows the menu's notice and changes nothing else.
  const docFullscreen = documentFullscreen(doc);
  const matchFullscreen = {
    active: () => docFullscreen.active(),
    toggle: (refused: () => void): void => { toggleFullscreen(docFullscreen, refused); },
  };
  // IP3: the readout is a page element (shown when SHOW FPS is on), so it is made at attach with the START menu it
  // belongs to (`attachTo`), as the touch layer is -- a prepare puts nothing on the page; null before.
  let fpsReadout: FpsReadout | null = null;
  // PAR-1 (research 253): WEAPON EXCHANGE and the dead's prompt -- `/testroom`'s (`./matchExchange`), on the lobby's
  // client and the map; the prompt's `%c` the pad's R2 (the match is played on a controller, OT.R29; the touch half is
  // PAR-5's).
  const exchange = mountExchange({
    net: () => net, map: () => map, side, loadouts, win, walking: () => walk.mode() === 'walk', device: () => promptDeviceOf(pads.count(), 'pad'),   // PAR-5: the pad, or a touch screen's INV
    quick: () => offeredQuickSlots(throws.inventory, () => armoryPart.world()),   // QSP-3 (R832: offered before the first spawn): the player's own quick slots (the R2 inventory's)
  });
  /**
   * PAR-2 (OT.R43): the seat ARMORY -- `/testroom`'s part (`./matchArmory`), mounted here but DORMANT (the PAR-2 review's
   * ruling, 2026-10-11): the original has no in-match ARMORY -- its ARMORY is the lobby's, before the launch (research 95
   * §4.1, 167 R167.1, 182 §4.5; `ARMORY_SEAT_READING`), which this page's lobby already shows (`./lobbyArmory`). So
   * `playing` is false: no hello of this page asks the room to hold a seat for it -- the lobby's does not, nor the one
   * `NetPage` sends when it reopens the socket after a drop -- and a seat it is told of anyway spawns at once (`ready`).
   * Its data is the lobby's ARMORY read (`o.armory`, PAR-3's one decode), its cues the match's audio, its lines the pad's
   * (OT.R29: no keyboard path); the round ends' decal and air clear is this page's `roundClear` (`./matchNet`). Its
   * development hook's `openArmory` is a playtest instrument that opens nothing while dormant.
   */
  const armoryPart = mountArmory({
    net: () => net, map: () => map, side, loadouts, answer: (kit) => { exchange.answer(kit); },
    playing: () => false, online: () => true, audio: { play: (name, at) => sound.audio.play(name, at), restart: (name) => sound.audio.restart(name) },
    device: () => 'pad',   // no `store`: dormant, it saves no loadout -- the lobby's ARMORY keeps the account's (matchChat's pin: no browser key)
    opened: () => { fly.setInputSuspended(true); },   // the game's input the screen's from this frame (`./main`'s)
    deadZone: () => fly.lookOptions().stick.deadZone,   // LATER 408: CONTROLLER OPTIONS' DEAD ZONE, the flick read through it
  });
  const { armory } = armoryPart;
  const voiceEl = new HudVoiceElement();   // MATCH-05: `./main`'s -- the HUD's voice element's state across frames (`./hudVoice`)
  // `./main`'s `setPlayMode`: `fire.bindKey()` (R, a development build's) -- through a target that drops every event
  // while the hold stands, as `./main`'s capture listener swallows every key under `loadingJoin.blocked` (main.ts:829;
  // the ONL-18d review's finding 1).
  const heldGate = new Map<EventListenerOrEventListenerObject, EventListener>();
  const gated = {
    addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      const call: EventListener = (e) => { if (o.blocked?.() ?? false) return; if (typeof fn === 'function') fn(e); else fn.handleEvent(e); };
      heldGate.set(fn, call);
      win.addEventListener(type, call);
    },
    removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      const call = heldGate.get(fn);
      if (call) { win.removeEventListener(type, call); heldGate.delete(fn); }
    },
  };
  /** `./main`'s canvas `mousedown`: the right button steps the zoom round (a browser adaptation, the mouse). */
  const onMouseDown = (e: MouseEvent): void => {
    if (!import.meta.env.DEV && !kbmNow()) return;                // RB-8 (OT.R114): a `kbm` page's mouse while offline
    if (e.button === 2 && !armory.isOpen() && !(o.blocked?.() ?? false)) firearm.stepZoom('cycle');
  };
  /** The tactical map (`./tacMap`): `./main`'s, made at attach for a `kbm` page only (M, - and =); null otherwise. */
  let tacMap: TacMap | null = null;
  /**
   * OT.R114 (RB.R4): the window as a `kbm` page's keys hear it -- a key pressed only while `kbmNow` answers true and the
   * hold does not stand (`./main`'s capture listener swallows them then); a key let go always, so nothing sticks. Each
   * listener kept, so the teardown lets them all go (`kbmOff`).
   */
  const kbmOn: [string, EventListener][] = [];
  const kbmWin = {
    addEventListener: (type: string, fn: EventListenerOrEventListenerObject): void => {
      const call: EventListener = (e) => {
        if (type === 'keydown' && (!kbmNow() || (o.blocked?.() ?? false))) return;
        if (typeof fn === 'function') fn(e); else fn.handleEvent(e);
      };
      kbmOn.push([type, call]);
      win.addEventListener(type, call);
    },
    removeEventListener: (): void => { /* let go together, at the teardown (`kbmOff`) */ },
  };
  const kbmOff = (): void => {
    for (const [type, fn] of kbmOn) win.removeEventListener(type, fn);
    kbmOn.length = 0;
    tacMap?.unbindKey();
    canvas.removeEventListener('wheel', onInventoryWheel);
  };
  /** The wheel's notches (`./inventoryWheel`): on the kit while walking, offline, no hold and no other menu over the game. */
  const wheelNotches = new WheelNotches();
  const onInventoryWheel = (e: WheelEvent): void => {
    if (!kbmNow() || (o.blocked?.() ?? false) || walk.mode() !== 'walk') return;
    if (armory.isOpen() || startMenu.isOpen() || taunts.isOpen() || exchange.isOpen()) return;
    const n = wheelNotches.take(e, performance.now());
    if (n !== 0) wheelInventory(throws.inventory, throws, n > 0 ? 1 : -1);
  };
  /** A key typed into a field (a panel's input or select) is the field's, never the game's. */
  const typing = (e: Event): boolean => {
    const t = e.target;
    return typeof HTMLElement !== 'undefined' && t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'SELECT');
  };
  /** A menu over the game holds the keys (the ARMORY, the START menu, TAUNTS, WEAPON EXCHANGE, the R2 inventory). */
  const menuHolds = (): boolean => armory.isOpen() || startMenu.isOpen() || taunts.isOpen() || exchange.isOpen() || throws.inventory.isOpen();
  /**
   * OT.R114 (RB.R4; the Forge's owner (crispy, OT.R112), 2026-11-16: "implement the same keys as the test room in forge"; a browser adaptation, the
   * original has no keyboard): `/testroom`'s keys on this match, each `./main`'s own, through `kbmWin` (offline only) --
   * X (the action: Cross's edges to the lifecycle, then the traversal's), Q / E (the peek), I (WEAPON EXCHANGE dead, the
   * R2 inventory alive, and their keys while open), 1-5 (the firearms and the equipment slots), B (the fire mode), and
   * the tactical map's M, - and =. Made once, at attach; let go at the teardown (`kbmOff`).
   */
  const bindTestroomKeys = (): void => {
    const target = kbmWin as unknown as EventTarget;
    // X's edges to the lifecycle as Cross's (`./main` main.ts:1637-1648), before the traversal's: the release fires the
    // page's context before `TraversalPage`'s keyup asks the walk's action.
    const isX = (e: KeyboardEvent): boolean => e.code === 'KeyX' && !e.ctrlKey && !e.metaKey && !e.altKey;
    target.addEventListener('keydown', ((e: KeyboardEvent) => {
      if (!isX(e) || walk.mode() !== 'walk' || !traversal.keysOpen() || typing(e)) return;
      if (traversal.respawnKeyInputActive()) return;   // RSP-8: the dead controller's
      acts.wiring.press();
    }) as EventListener);
    target.addEventListener('keyup', ((e: KeyboardEvent) => {
      if (e.code === 'KeyX' && !traversal.respawnKeyInputActive() && acts.wiring.lifecycle.down()) acts.wiring.release();
    }) as EventListener);
    // X, Q and E on the traversal (`./main`'s `traversal.bindKeys`), not while the ARMORY or the R2 menu holds the keys.
    traversal.keysOpen = () => !armory.isOpen() && !(o.blocked?.() ?? false) && !throws.inventory.isOpen();
    traversal.bindKeys(target, kbmNow);
    // WEAPON EXCHANGE and the R2 inventory (`./main` main.ts:755-798): open, every key but Esc is the menu's.
    target.addEventListener('keydown', ((e: KeyboardEvent) => {
      if (exchange.input.key(e.code, true, false)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey || e.code === 'Escape' || typing(e)) return;
      if (armory.isOpen() || startMenu.isOpen() || taunts.isOpen()) return;
      exchange.refresh();
      const open = exchange.isOpen();
      let taken = e.repeat ? open : exchange.menu.key(e.code, exchange.gate());
      if (taken) exchange.input.key(e.code, true, true, e.repeat);
      // Alive, `I` is the R2 inventory's (INVENTORY_MENU_KEYS_READING), and its keys while it is open.
      if (!taken && !open && walk.mode() === 'walk') taken = e.repeat ? throws.inventory.isOpen() && Object.hasOwn(INVENTORY_MENU_KEYS_READING, e.code) : throws.inventory.key(e.code);
      if (!taken) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }) as EventListener);
    target.addEventListener('keyup', ((e: KeyboardEvent) => {
      if (exchange.input.key(e.code, false, false)) { e.preventDefault(); e.stopImmediatePropagation(); }
    }) as EventListener);
    // 1 the rifle, 2 the sidearm, 3-5 the equipment slots (`./kit` `hotkey`, main.ts:801-808); B the fire mode (main.ts:809-814).
    target.addEventListener('keydown', ((e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || walk.mode() !== 'walk' || typing(e) || menuHolds()) return;
      if (e.code === 'KeyB') { firearm.switchFireMode(); return; }
      const key = hotkey(e.code);
      if (!key) return;
      if ('firearm' in key) firearm.selectFirearm(key.firearm);
      else throws.takeSlot(key.equipment + 1);
    }) as EventListener);
    // The wheel on the kit (`./inventoryWheel`): the R2 inventory's highlight open, the next slot closed.
    canvas.addEventListener('wheel', onInventoryWheel);
    // The tactical map (`./main` main.ts:436-438): M while walking, - and = its zoom.
    if (tacMap) {
      tacMap.bindKey(target, () => fly.pose().yaw, kbmNow);
      tacMap.onToggle = (open) => hud.setTacMapOpen(open);
    }
  };
  // PAR-6 (research 255 s1): the characters' shadow -- `/testroom`'s (`./charShadow` `mountCharShadow`): the map's vector at
  // `place`, the body's programs for the map warmed, its map drawn each frame before the world, freed at the teardown.
  const shadow = mountCharShadow();
  /** The body the shadow was warmed for (`./main`'s `warmWalk` shadow line): once a body and the renderer are in. */
  let shadowWarmed: BodyView | null = null;
  const warmShadow = (): void => {
    const r = renderer, v = ownBody.view();
    if (!r?.prepare || !v || shadowWarmed === v) return;
    shadowWarmed = v;
    void shadow.warm(v.group, scene, (objects, sc, camera, options) => r.prepare!(objects, sc, camera, options), () => gone || ownBody.view() !== v)
      .catch(() => { /* a stale warm-up is dropped */ });
  };
  /**
   * LATER 253: the map's effects -- and with them the scene -- compiled before the first shot and the first blast
   * (research 90 items 16 and 19, `./main`'s `warmEffects`): once a map and the renderer are in.
   */
  let effectsWarmedFor: LoadedMap | null = null;
  /** BLACK-GAP (`./loadingHold`): the map whose whole-scene warm (`warmEffects`: the renderer's compile jobs) has settled. */
  let sceneWarmedFor: LoadedMap | null = null;
  const warmEffects = (): void => {
    const r = renderer, m = map;
    if (!r?.warm || !m || effectsWarmedFor === m) return;
    effectsWarmedFor = m;
    // LATER 987 review F1: a mount torn down meanwhile (a dropped lobby prepare: `gone`) marks nothing -- its phase would
    // reopen the closed load's diagnostic lane (`./matchDiagPage` `followLoad`).
    const settled = (): void => { sceneWarmedFor = m; if (map === m && !gone) markLoad('warm-settled'); if (map === m && !gone) view?.startLodPool?.(); };   // IP3 (`./loadMarks`): the current map's   // BLACK-GAP (`./loadingHold`): the scene's compile jobs settled; a stale one too
    void warmMapEffects(firearm.effects, () => { fly.camera.updateMatrixWorld(); return r.warm!(scene, fly.camera); }).then(settled, settled);
  };
  /** The map the throwables were warmed for (research 90 #23, `/testroom`'s `warmWalk`): once a map, the renderer and the map in. */
  let warmedFor: LoadedMap | null = null;
  const warmThrows = (): void => {
    const r = renderer, m = map;
    if (!r?.prepare || !m || warmedFor === m) return;
    warmedFor = m;
    void throws.warm((objects) => r.prepare!(objects, scene, fly.camera, { stale: () => gone || map !== m })).catch(() => { /* a stale warm-up is dropped */ });
  };
  // LATER 1321 (a browser adaptation; the frame cap is VS-4's): a fit resizes the canvas, which clears it, so the next
  // animation frame must draw even where the cap would skip it (`drawGate.restart` at that frame's start), else the
  // browser presents the cleared canvas -- one black frame (a phone's browser bar, a rotation, a window resize).
  let fitSinceFrame = false;
  const fit = (): void => {
    if (!renderer) return;
    fitSinceFrame = true;
    // CPS-4a (CPS.R7, a browser adaptation): the render scale's ceiling for the canvas's box (`./videoSettings`), met at
    // the ratio's next tick (`AdaptiveRatio.setCap`); the PS2 frame below draws its 640 x 448 whatever it is. VS-7 review
    // F2: the v2 percent and ceiling (`renderCapForV2`; Balanced's 100 / 1440 is `renderCapFor('balanced')` exactly).
    // VIDEO-SHAPE (`./shape`, a browser adaptation): under Modern the drawing buffer is the shape's (`shapeBox`) over the
    // canvas's client box -- under 4:3 that box is already the 4:3 one (`SHAPE_43_CLASS`); under 4:3 stretched the canvas
    // keeps the window and the browser stretches the 4:3 buffer over it -- and the cap is met on that buffer.
    const area = { width: Math.max(1, canvas.clientWidth), height: Math.max(1, canvas.clientHeight) };
    const shown = effectiveShape(shape, picture);
    const { buffer } = picture === 'ps2' ? { buffer: area } : shapeBox(shown, area);   // PS2: its 640 x 448 frame, the cap on its box as before
    const width = buffer.width, height = buffer.height;
    adaptiveRatio.setCap(renderCapForV2(renderPct, renderCeiling, globalThis.devicePixelRatio, wantsTouchControls(), width, height).ratioCap);
    if (picture === 'ps2') {
      // OT.R79's PS2 picture, `./main`'s (:1638-1642): the console's 640 x 448 frame, its projection from the map's own
      // half-angles, stretched onto the 4:3 box (`PICTURE_PS2_CLASS`).
      renderer.resize(PS2_FRAME.width, PS2_FRAME.height);
      fly.setAspect(map?.camera ? Math.tan(map.camera.hfov) / Math.tan(map.camera.vfov) : PS2_ASPECT);
      return;
    }
    renderer.resize(width, height);
    // VIDEO-SHAPE: both 4:3 shapes draw the PS2 branch's projection above, at Modern sharpness, so they frame exactly as
    // the PS2 picture does; stretched is only wider on the screen, never more of the world. Fill keeps the canvas's aspect.
    // That projection's level, by axis (the source re-read, 2026-11-21): HORIZONTAL is the original's, a reading -- the
    // map's half angle `m_hfov` off the disc (`@s2u/scene` `cameraParams.ts`, the map's `MP*.ZED` `cameras/camera` record
    // 0x20) as `FUN_002915f0`'s 320 / tan(hfov) (research 83, research 381 §2). VERTICAL is NOT shown to be the original's:
    // the port takes tan(`m_vfov`) (0x24), where the re-read finds the engine rewriting the vertical half angle as
    // hfov x 448 / 640 and using one focal length on both axes (reading, pending review; research 140 :123-126 says the
    // same of the menu's camera) -- by that reading the port shows about 7 % less of the world top to bottom. Pre-existing
    // in the PS2 picture; its own task. The Shape row itself is a browser adaptation.
    fly.setAspect(shown === 'fill' ? width / height : map?.camera ? Math.tan(map.camera.hfov) / Math.tan(map.camera.vfov) : PS2_ASPECT);
  };
  // OT.R79 (LATER 378; `./picture`): VIDEO MODE's picture -- MODERN (the default: native, what the match drew before), PS2
  // (`./main`'s PS2: the frame, the HUD's, the canvas's 4:3 box), EXPERIMENTAL (Modern with the test room's experimental
  // renderer at its defaults) -- applied now, when the renderer comes, and at a change. The detail pass is on under all
  // three (the world's default; `./startupSettings` `resolveVisuals`, PF-30), so the picture leaves it alone. Its detail
  // distance (PF.R60, `./detailDistance`, a browser adaptation): 1 (the original) under PS2, else the page's one
  // stored factor (2 by default), heard while the match runs.
  let picture: VideoPicture = o.picture?.get() ?? VIDEO_PICTURE_DEFAULT;
  let shape: VideoShape = o.shape?.get() ?? VIDEO_SHAPE_DEFAULT;   // VIDEO-SHAPE (`./shape`): the canvas's shape under Modern
  let hdPack: HdServedPack | null = null, hdLogged = '';
  // B206 ML-3 (ML.R5, R9, R11, R13): the texture pack chosen in MODS -- read at the mount and at each change notice, under
  // every picture, never the picture's switch -- applied to this match's world; ML-4 (ML.R10): behind the overlay, its
  // work spread over the frames (`ApplyFrames`), the room and this page's frame running on. The online guard is on: the
  // front end's match is a room on a server, other players in it or free to join (the Forge's Play too).
  const packFrames = new ApplyFrames();
  // HD-DIAG (the owner, 2026-12-08; a playtest instrument, a browser adaptation): the page's HD pack report, told this
  // match's applies by its pack (`HdServedOptions.report`) and the map each world brings; it reads counts only.
  const packReport = installPagePackReport(pageDeviceClass);
  packReport.setContext('match-mount', null);
  let packHudUp = false;                              // WM-PACKS-CHIP review F2: this match's HUD renders this frame (set where it is shown below)
  const packOverlay = new PackApplyOverlay(canvas.ownerDocument, () => packHudUp, undefined, undefined, () => canvas.style.visibility !== 'hidden', true);
  const offPackDiag = feedPackDiag(() => (hdPack ? { ...hdPack.diag(), ...packUploadDiag(packFrames.uploadStats) } : null));   // B-48 (b): contextdiag's hp (`./matchDiag`)
  const offPackChip = feedPackApplyChip(() => packOverlay.hudChip());   // WM-PACKS-CHIP (an adaptation): while this match's HUD is up it draws the chip
  const packs = new PackApplier<TexturePackTarget>({
    choice: o.texturePacks?.choice ?? pageTextureChoice(),
    registry: hdTextures,
    hd: o.texturePacks?.hd ?? (() => hdPack = new HdServedPack(undefined, (text) => {
      const k = text.replace(/\d+/g, '#'); if (k !== hdLogged) { hdLogged = k; console.info(`[hd] ${text}`); }
      packOverlay.update(hdPack?.progress() ?? null, 'hd');
    }, undefined, pageHdStore(),
    // ML-4 (ML.R10) and GM-13d: the pack's decodes, keys and alpha rescale in the decode worker (`HdPackDecoders`).
    lazyHdPackDecoders(() => import('./hdMenuTextures').then((m) => new m.HdMenuDecoder())),
    { storeOnly: true, report: packReport, runtime: { opaqueGuard: () => true, frames: packFrames } })),
    gx: o.texturePacks?.gx ?? (() => pageGxPacks((r) => { packOverlay.update(gxApplyProgress(r)); }, packFrames)),
  });
  const detailDistance = detailDistanceKeeper();
  const applyDetailDistance = (): void => { view?.setDetailDistance(detailDistanceFor(picture, detailDistance.get())); };
  const offDetailDistance = detailDistance.observe(() => { if (!gone) applyDetailDistance(); });
  // CPS-4a (CPS.R7, a browser adaptation; `./videoSettings`): the page's video settings, heard while the match runs -- the
  // render scale (`fit`'s cap), the Shadows switch (a player's switch over the player's own render-map shadow alone,
  // which the original casts while its shadows global `DAT_003df138` is on; off, the map cleared once and its frame line
  // skipped; the global and its values unchanged. LATER 1956 (R375): the world's drop shadows are always drawn, in every
  // mode and device class -- no setting, preset or profile turns them off) and SHOW FPS (the START menu's readout, one key).
  const video = videoSettingsKeeper();
  const videoAtMount = video.get();
  const videoV2 = videoSettingsKeeperV2();
  let filtering = videoV2.get().filtering, anisotropic = false;
  const mountToken = {};
  const applyFiltering = (): void => {
    if (!renderer) return;                             // the device's maximum is known once the renderer is made
    anisotropic = picture === 'modern' && filtering === 'anisotropic';   // review F3: Modern only (never PS2, nor a stored HD)
    anisotropyHolder = mountToken;                     // review F2: the page's sampling is this mount's now
    setWorldAnisotropy(anisotropic);
  };
  // VS-7 review F2: the percent and the ceiling read once at the mount (Automatic's resolved rows: a probe's result applies
  // from the next match), then heard through the v2 keeper below.
  let renderPct = videoV2.get().renderScalePct, renderCeiling = videoV2.get().ceiling;
  // VS-10 F3 (a browser adaptation): the perf report's class, preset word and resolved rows read once here, beside the rows
  // `fit()` draws, and handed to the teardown's report -- a probe that saves mid-match (from the next match) never relabels this one.
  const videoAtStart = ((): ReturnType<typeof pageVideoReading> | null => { try { return pageVideoReading(); } catch { return null; } })();
  let shadowsOn = videoAtMount.shadows;
  const offVideo = video.observe((v) => {
    if (gone) return;
    if (v.shadows !== shadowsOn) { shadowsOn = v.shadows; if (!shadowsOn) shadow.shadow.clear(); }
    if (fpsReadout && v.showFps !== fpsReadout.shown()) fpsReadout.toggle();   // IP3: the readout exists from the attach; made, it reads the stored setting
  });
  // VS-5 (VS.R5, VS.R6; browser adaptations): the Shadows tier (Off is the switch above) and the Colour filter, now and live.
  const applyTierAndFilter = (v: VideoSettingsV2): void => { if (v.shadows !== 'off') shadow.shadow.setTier(v.shadows); colourFilter(canvas, v.colourFilter); };
  applyTierAndFilter(videoV2.get());
  const offTierFilter = videoV2.observe((v) => { if (!gone) applyTierAndFilter(v); });   // VS-5 (the keeper is VS-6's above)
  const applyPicture = (): void => {
    const ps2 = picture === 'ps2';
    applyXboxPs2Effects(firearm, pageDeviceClass(), picture);
    applyDetailDistance();
    canvas.classList.toggle(PICTURE_PS2_CLASS, ps2);
    canvas.classList.toggle(SHAPE_43_CLASS, !ps2 && effectiveShape(shape, picture) === '4:3');   // VIDEO-SHAPE: Modern's 4:3 box (PS2 has its own)
    hud.setPresentation(ps2 ? 'ps2' : 'native');
    renderer?.setPresentation?.(ps2 ? 'ps2' : 'native');
    renderer?.setExperimental?.(matchExperimentalOf(readSaturation()));   // LATER 1899: the off settings at Saturation's 1.00
    // B206 ML-3 / ML-6 (ML.R11, OT.R110): the HD pack follows the MODS choice (`packs` above), not the picture; the HD
    // (GoE SouL) picture is removed; the experimental renderer is off under both at Saturation's 1.00, else on with the grade's saturation alone (LATER 1899).
    applyFiltering();                                  // VS-6: the keeper's Texture filtering under this picture
    fit();
  };
  const offPicture = o.picture?.observe((p) => { if (!gone) { picture = p; applyPicture(); } }) ?? ((): void => {});
  const offShape = o.shape?.observe((s) => { if (!gone) { shape = s; applyPicture(); } }) ?? ((): void => {});   // VIDEO-SHAPE: live, as the picture
  const offSaturation = observeSaturation(() => { if (!gone) renderer?.setExperimental?.(matchExperimentalOf(readSaturation())); });   // LATER 1899: Saturation live, the renderer's settings alone (the review fold, F2)
  applyPicture();
  // VS-6 (the spec's §4.2 Texture filtering, a browser adaptation): the keeper's `filtering`, live -- Anisotropic on under
  // the Modern picture once the renderer has said its maximum, never under PS2 (`./experimentalWorldSampling`
  // `setWorldAnisotropy`, the experiment's gate not asked); let go at the teardown if this match turned it on.
  const offFiltering = videoV2.observe((v) => { if (!gone && v.filtering !== filtering) { filtering = v.filtering; applyFiltering(); } });
  // PAR-12 (research 255 s2): `./main`'s viewport and pixel ratio (`./matchViewport`) -- the window's resize, the phone
  // browser bar's and the rotation; the ratio capped for the device and traded for frames, not while the loading hold stands.
  const unwatchViewport = watchViewport(win, fit);
  const ratioDefer = deferredRatio();                // B1-RATIO-ORDER (`./matchViewport` `deferredRatio`)
  /** LATER 1327 (b) (a telemetry adaptation): this match's frames by phase, for its perf report (`./perfPhases`). */
  const perfPhases = new PerfPhases();
  const adaptiveRatio = new AdaptiveRatio(pixelRatioCap(globalThis.devicePixelRatio, wantsTouchControls()), autoAdaptiveOptions(videoV2.get().preset));   // VS-7: Automatic's floor is the device class's
  // VS-7 (VS.R7, a browser adaptation): Automatic's first-match probe, null once saved or under a preset; VS-10 F2: it re-reads
  // the preset before its save (`still`) and stops at a Restore defaults inside its window. PROBE-EXPIRY (a browser
  // adaptation): a frame drawn while the governor stands under its cap restarts the probe's window (`snapshotBelowCap`).
  let autoProbe = firstMatchProbe(videoV2.get().preset, undefined, { still: () => videoV2.get().preset === 'auto', scaleBelowCap: () => snapshotBelowCap(adaptiveRatio.snapshot()) });
  // RENDER-SCALE-LINE (a browser adaptation and playtest instrument): the HD pack report's render-scale line, read at each
  // report -- the governor's snapshot, the drawing buffer's size, the preset and what Automatic resolves to, the saved
  // probe, the renderer and its demotion. It reads; it changes nothing. Taken off at the teardown.
  const offRenderScale = packReport.setRenderScale(() => ({ scale: adaptiveRatio.snapshot(), width: canvas.width, height: canvas.height,
    preset: videoV2.get().preset, resolved: videoV2.get().preset === 'auto' ? presetOfRows(autoResolved()) : null,
    probeSaved: autoSavedAge() !== null, probeAgeMs: autoSavedAge(), probeHow: autoSavedHow(), backend: renderer?.backend ?? null, demoted: readGraphicsDemoted() !== null }));   // PROBE-EXPIRY: the result Automatic honours, and its age
  // RENDER-SCALE-RETURN (a browser adaptation): the page shown again is told to the governor, which holds its steps and
  // restarts its counts at its next frame (`AdaptiveRatio.pageShown`); the class stays free of the page, as the loading
  // hold is handed to its `frame`. Let go at the teardown.
  const onPageShown = (): void => { if (doc.visibilityState !== 'hidden') adaptiveRatio.pageShown(); };
  doc.addEventListener('visibilitychange', onPageShown);
  // HS-074 (a browser adaptation): a hidden page runs no frame, so the scope's heartbeat is stopped here; the next frame starts it.
  const onPageHidden = (): void => { if (doc.hidden) sound.audio.setHeartbeat(null); };
  doc.addEventListener('visibilitychange', onPageHidden);
  // VS-4 (VS.R2, a browser adaptation with no original; `./frameCap`): the frame cap's gate -- draws skipped between the
  // cap's intervals, the simulation, the net's frame and the timed rules stepped every animation frame as before -- and
  // the performance overlay's mode, both the v2 keeper's, heard while the match runs. The ratio's frame-time target
  // follows the cap where VS-3's `setTarget` exists, for a cap below 60 only (review F2: a 120 cap on a 60 Hz display
  // must not ask an 8.3 ms frame the display never gives); 0 is the ratio's default target.
  const drawGate = frameCapGate(videoV2.get().frameCap);   // VS-4 (the keeper `videoV2` is VS-6's above, one per mount)
  const capTarget = (cap: FrameCap): void => {
    const ratio = adaptiveRatio as unknown as { setTarget?: (ms: number) => void };
    if (typeof ratio.setTarget === 'function') ratio.setTarget(cap > 0 && cap < 60 ? 1000 / cap : 0);
  };
  capTarget(drawGate.cap());
  // RENDER-SCALE-CLIMB (a browser adaptation): Options > Video's Dynamic resolution -- Off holds the cap (`AdaptiveRatio.setDynamic`).
  adaptiveRatio.setDynamic(videoV2.dynamicResolution());
  const offVideoV2 = videoV2.observe((v) => {
    if (gone) return;
    adaptiveRatio.setDynamic(videoV2.dynamicResolution());
    if (v.frameCap !== drawGate.cap()) { drawGate.setCap(v.frameCap); capTarget(v.frameCap); }
    if (v.renderScalePct !== renderPct || v.ceiling !== renderCeiling) { renderPct = v.renderScalePct; renderCeiling = v.ceiling; fit(); }   // VS-7 review F2
    fpsReadout?.refresh();
  });

  /** IP3: the assets `place` put up -- its hand-off lines (`gameLines`, `soundLines`) run at attach when it came first. */
  let placed: MatchAssets | null = null;
  /** The HUD's game line and GAME DETAILS (the session's variables: the hand-off's), `place`'s -- at attach for a prepare. */
  const gameLines = (m: LoadedMap): void => {
    // DGR A2 (OT.R137): the welcome's game type names the caption (`roomModeName`): SUPPRESSION in the owner's respawn room.
    hud.setGame(variantGameName(m.name, m.archive, o.handOff?.welcome?.variant), o.gameMode ?? roomModeName(mapRankOf(m)?.mode ?? '', o.handOff?.welcome?.gameType));
    hud.setGameDetails(o.gameVars ? () => sessionGameDetails(o.gameVars!) : null);
  };
  /**
   * The map's sound in, `place`'s -- at attach for a prepare (IP3: nothing audible before it; the audio holds no bank, so
   * every play before is dropped unheard).
   */
  /** SOUND_JIT_WARM_ADAPTATION: the first world frame drawn -- the load is over, no load lane is started after it. */
  let loadOver = false;
  const soundLines = (a: MatchAssets): void => {
    sound.setData(a.sound?.data ?? null, a.map.snowFootsteps);   // `./main`'s worker answers: the map's banks, the round's cues, then the loops
    taunts.setData(a.sound?.data ?? null);             // TAUNTS: the vocals, the defaults, the captions (`./matchTaunts`)
    menuCaptions = a.sound?.data?.taunts?.captions ?? null;   // MATCH-01: the START menu's HudCLOC strings
    hud.setLocCaptions(menuCaptions);                  // LkPaioX5 (b): the action caption's HudCLOC strings (the bomb's)
    chat.setData(a.sound?.data ?? null);               // TACTICAL ORDERS and MESSAGES: the records, the defaults (`./matchChat`)
    if (a.sound) sound.setLoops(a.sound.loops);
    // SOUND_JIT_WARM_ADAPTATION (`./audio`): the warm set decoded and rendered once behind the loading screen, a callback
    // at a time; the first world frame ends it (`endLoad`) and the frames' `pump` takes the rest.
    if (!loadOver) sound.audio.warmDuringLoad((run) => { globalThis.setTimeout(run, 0); });
  };
  /** The side the seat's own lines last put on (`seatLines`); null before a map. */
  let seated: Side | null = null;
  /**
   * MENU-SIDE: the seat's own lines -- its side's body and default kit until the room's spawn names the kit, never the
   * SEAL's for a Terrorist seat (`./main`'s `show` places a SEAL: /testroom's page has no seat before its welcome).
   * `place`'s, and IP3's side change before the launch (`reseat`, 5d's ruling (a)): one function, never a copy.
   */
  const seatLines = (m: LoadedMap, seat: Side): void => {
    seated = seat;
    ownBody.reset(bodyForTeam(m, seat));
    ownAnimSet(seat);                                  // GUARD-ANIM-SET: the seat's side's anim set with its body
    loadouts.spawn(seat, { network: true });
    firearm.hangKit(true);                             // `./main`'s `show`: `hangKit(true)`, then `spawnKit(side)`
    firearm.spawnKit(seat);
  };
  /**
   * IP3 (5d's ruling (a)): the side source changed while the match is prepared (SWITCH TEAMS in the game lobby): the seat's
   * own lines again for the new side, and only what they add compiled -- the new body's shadow programs (`warmShadow`, from
   * the body's `attach`) and the body with the kit it now holds (the held models hang under its group, `Play.setWeapon`):
   * `ViewerRenderer.prepare` on that one group, never the scene's whole `warm` again. Not both sides up front (5d). Nothing
   * before a map is placed (`place` reads the side then), nor once the `NetPage` seats the page (`followTeam`).
   */
  const reseat = (): void => {
    const m = map, seat = side();
    if (gone || !m || net || seat === seated) return;
    seatLines(m, seat);
    // PRE-SPAWN-SIDE (PRE_SPAWN_STAND_SIDE_READING, research 222 s12; the review's finding): while the room has not spawned
    // the seat, the walk and the camera stand at the new side's start, as `place` stood them at the old one's; once it has,
    // the body is the room's and stays where it is.
    if (!spawned && view) {
      const stand = standOf(m, view, seat);
      fly.lookFrom(stand.from, stand.to);
      walk.setGround(m.ground, stand.feet, world?.grid ?? null);
    }
    const r = renderer, v = ownBody.view();
    if (!r?.prepare || !v) return;
    void r.prepare([v.group], scene, fly.camera, { stale: () => gone || map !== m || ownBody.view() !== v }).catch(() => { /* a stale warm-up is dropped */ });
  };

  /** The world on the scene, as `./main`'s `show` puts a map up -- in one go, the loading screen already gone. */
  const place = (a: MatchAssets): void => {
    const m = a.map;
    map = m;
    play.setShadeMap(m.ai);                        // BODY-SHADE: the own body's shade from this map's AI maps
    if (attached) setMapInPlay(mapBrightnessKey(m.archive, o.handOff?.welcome?.variant));   // LATER 1666 (a browser adaptation): this map's own brightness over BRIGHTNESS -- a prepare's place (`./lobbyPrepare`) waits for the attach (the review's F1)
    placed = a;
    clips = a.clips;
    lighting.rig = m.lightRig;
    cameraFog.load(fog, m);                            // the load writes the store and the base (D4:L238271-238277); none without a camera key
    if (o.forgeLighting) cameraFog.setBase(fog, lightingFog(fog, o.forgeLighting.timeOfDay, o.forgeLighting.keepFogColour === true).color);   // a product adaptation: the forge's time of day is the base
    hud.setBitmaps(m.hud);
    setRoundChatIcons(hud, roundChatIconsFrom(m.hud));   // ROUND-CHAT (RC-4, V21.R15a): the disc's skull, the drawn eye
    hud.setNavPoints((m.tac?.points ?? []).filter((p) => p.kind === 1));
    if (attached) gameLines(m);
    const built = buildWorld(m);
    if (o.brighten !== undefined) built.setLighting(lighting);
    markLoad('world-built');                           // IP3 (`./loadMarks`): a measurement mark
    // FG-39 (the forge's day/night in Play): the world takes the caller's brighten. Its rig is the map's own, as
    // `buildWorld` starts it (`lighting.rig = m.lightRig` above), so this moves the brighten uniform and re-bakes nothing;
    // with no brighten named -- every match but the forge's -- the world is built and lit exactly as before.
    view = built;
    packReport.setContext('match-mount', m.name);     // HD-DIAG: the world's apply named by its map
    packs.setWorld(built, m.textures);                // B206 ML-3: the MODS texture pack on the new world (ML.R8, R9)
    applyDetailDistance();                            // PF.R60: the picture's detail distance on the new world
    scene.add(built.group);
    if (o.extraWorld) scene.add(o.extraWorld);        // LATER 456: the Forge's content props, after the world (unset, none)
    firearm.clearMap(m);                              // the marks, the shade and the clip, the FOV, the view states (`./matchFirearm`)
    throws.setMap(built, m);                          // the throwables' models and bitmaps (`./matchThrow`)
    const worldMarks = firearm.setWorld(built);
    throws.setMarks(worldMarks);                      // the scorches take the marks' shade and clip
    firearm.setView(m);
    firearm.setEffects(a.effects ?? null);
    // FORGE_OBJECT_PLACE_ADAPTATION: a Forge layout's ambient effects, from the map's start (`./forge/forgeObjects`).
    playForgeAmbients(firearm.effects, m.meta?.forgeAmbients);
    if (attached) soundLines(a);                       // IP3: a prepare's at its attach
    else if (a.sound) sound.audio.stageWarm(a.sound.data, (run) => { globalThis.setTimeout(run, 0); });   // SOUND_JIT_WARM_ADAPTATION: staged, nothing installed; the attach's `setData` adopts it
    for (const add of [...built.revealWorld, ...built.revealProps]) { try { add(); } catch { /* one object's failure is not the world's */ } }
    // LATER 2062: the clip's indices and placement tables built now, the world's objects all added -- not in the frame
    // that fires a round. Here and not at the clipper's making: the group is empty until the loop above has run.
    worldMarks.clipper.prepare();
    const extent = built.box.min.distanceTo(built.box.max);
    // The near the game's own camera clips at (`gameCameraNear`, 0.05 x the map's `m_near_plane`, research 90 §10.4; a map
    // with no record takes the 4 every disc map carries); the replay's and the spectator's views ride this camera.
    fly.setClipPlanes(gameCameraNear(m.camera?.nearPlane ?? 4), Math.max(2000, extent * 1.6));
    if (!m.camera) { Object.assign(fog, fogForExtent(extent)); fog.altitude = null; }
    refreshFog();
    fly.setScale(m.metersPerUnit);
    // MENU-SIDE: the seat's side from the first frame (the lobby's client knows it: its welcome, or the game lobby's
    // view after a SWITCH TEAMS; IP3: before attach, stage 1's side source) -- `seatLines`, once the map's shadow vector and
    // its kit tables are in (IP3: moved ahead of the seat's lines, which both `place` and `reseat` run).
    const seat = side();
    shadow.setMap(m);                                  // PAR-6: `./main`'s `show` -- the map's ShadowVector
    loadouts.setMap(m.arsenal?.table ?? null, m.arsenal?.map ?? null);
    seatLines(m, seat);
    const shown = withVictoryClips(clips, m.victory);   // research 303: the map's dances on the bodies (the others' now)
    play.setClips(shown);
    traversal.setClips(shown);                         // ACT-1: `./main`'s -- the traversal's roots come from the clips
    remote.setClips(shown);
    setRemoteMap(remote, m, lighting, () => view);
    const stand = standOf(m, built, seat);                // PRE-SPAWN-SIDE: the seat's own start (PRE_SPAWN_STAND_SIDE_READING)
    fly.lookFrom(stand.from, stand.to);
    // MAP-02 (`./matchWorld`, MATCH-GAPS): the page's world on the walk's hull and grid, drawn by the view, zAnim's
    // opening state -- /testroom's `pageWorld` lines; a program's sound on the match's audio, its effect the firearm's.
    // A world that will not build (a map's metadata it cannot take) is logged and left out: the match joins without one
    // and C4 finds no target, as before MATCH-GAPS (the review's finding 2).
    try {
      world = buildPageWorld(m, {
        setNodeActive: (path, on) => { view?.setNodeActive(path, on); },
        setNodeOpacity: (path, f) => { view?.setNodeOpacity(path, f); },   // PB-9b: `./main`'s, the bases' pulse
        setNodeUvOffset: (path, u, v) => { view?.setNodeUvOffset(path, u, v); },   // LATER 782: the shore's scroll
        moveNode: (path, delta) => { view?.moveNode(path, delta); },   // LATER 951: a sky held at the camera
        sound: (name, at, volume) => { sound.sceneSound(name, at, volume); },   // OBF-31: none under the round screens
        soundSlot: (key, verb, name, at, volume) => { sound.sceneSlot(key, verb, name, at, volume); },   // LATER 2025 (2): held voices
        effect: (name, at) => { firearm.effects.play(name, { position: at, normal: [0, 1, 0] }); },
        log: (line) => { console.info(line); },
        message: (text, colour) => { postScriptMessage(hud, text, colour); },   // a Forge switch's script's message
        scriptRound: (op, at) => { firearm.effects.scriptRound(op, at); },   // FORGE_SCRIPT_BLAST_ADAPTATION: its look; the room's its damage
      }, a.effects?.ambient ?? null);                  // LATER 409 F1: the effect runner's ambient, played by it alone
    } catch (e) {
      world = null;
      console.warn("the match's world would not build:", e instanceof Error ? e.message : String(e));
    }
    walk.setGround(m.ground, stand.feet, world?.grid ?? null);
    regionCull.reset();                               // LATER 415's review, F2: a new map, new nodes
    doors.setMap(m.doors, m.ground, m.ai, m.meta?.actions); // ACT-1: `./main`'s DOORS -- on the hull the walk stands on, shut as the disc has them
    gates.setMap(m.gates, m.ground, m.doors?.length ?? 0);   // MAP-07: `./main`'s gates -- the snapshot's tail, after the doors
    cranes.setMap(m.cranes, m.ground);                 // Chain Reaction: `./main`'s hooks, on that same hull
    walk.setMode('walk');                              // the match is played on foot; the room's spawn stands the mover
    warmThrows();
    warmEffects();                                     // LATER 253: the effects and the scene, as `./main`'s
  };


  // BLACK-GAP (`./loadingHold`): the assets settled -- a frame drawn from here on is the world's.
  let worldIn = false;
  let firstDrawn = false;
  let frameRecordOn = false;                           // the match's frame record begun (`./frameSampler`; an instrument)
  const firstHold = firstFrameHold();                  // XBOX-WARM (`./firstFrameHold`): the world's draws before the first frame
  const packHold = packRevealHold(undefined, (what, ms) => { const p = hdPack?.progress(); console.info(`[pack-hold] ${what} ${Math.round(ms)} ms ${p ? `${p.applied}/${p.total}` : '-'}`); });                  // B-48 (`./packRevealHold`; product track): the loading screen held while the HD pack applies, capped
  let worldDraws = 0;                                  // frames rendered since the world was ready to draw (IP3: and attached)
  /** IP3: stage 1's gate -- the same frames counted from the mount, attached or not; told once (`MatchStageOne.prepared`). */
  let readyDraws = 0;
  let readyTold = false;
  const tellReady = (ok: boolean): void => { if (!readyTold) { readyTold = true; first.prepared?.(ok); } };
  /** IP3: `join()`, the hand-off's (made at attach); before attach the assets' settle waits for it there. */
  let joinNow: (() => void) | null = null;
  o.assets.then((a) => {
    if (gone) return;
    // A Forge layout that places escort objects (`./forge/playObjectives` names its escort zones on the map only then):
    // its escort's fallback lines on; any other map, a disc map played unchanged included, off (FP-1b, REVIEW-B 13).
    if (a) sound.roundAudio.round.forgeEscortLines = Array.isArray((a.map as { forgeEscortZones?: unknown }).forgeEscortZones);
    if (a) place(a);
    worldIn = true;
    joinNow?.();
  }, () => { if (!gone) { worldIn = true; joinNow?.(); } });
  // NO-BACKEND-NOTICE (#790): the renderer's promise kept, watched from the attach (`./matchNoBackend`); its stop at the teardown.
  let noBackend: (() => void) | null = null;
  let lostLeave: (() => void) | null = null;          // LATER 896: the lost notice's Leave match, this mount's
  // MATCH-RENDERER-RETRY (#790): A, the browser's creation error heard from the first ask; B, one retry of a refused
  // renderer on a fresh canvas over this one (the mount's own canvas only), the save reported on contextdiag.
  const creationError = watchCreationError(canvas);
  let freshDraw: { canvas: HTMLCanvasElement; stop(): void } | null = null;
  let drawn: HTMLCanvasElement | null = null;          // the canvas the renderer was made on (the first, or a retry's): its context the one to lose
  const made = rendererWithRetry(canvas, o.renderer ?? pageRenderer, {
    retry: own, gone: () => gone, fresh: () => (freshDraw = freshCanvasOver(canvas)).canvas,
    refused: (first) => { console.warn('the match would not draw (retrying once):', errText(first) ?? ''); },
    retried: (first) => { matchDiag.lost('renderer-retry-ok', globalThis.performance?.now() ?? 0, noBackendExtra(first, creationError.last())); },
  }).then((m) => { drawn = m.canvas; return m.r; });
  made.then((r) => {
    if (gone) { r.renderer.dispose?.(); if (r.backend === 'webgl2') loseWebgl2(drawn); return; }
    renderer = r;
    markLoad('renderer');                              // IP3 (`./loadMarks`)
    packFrames.setUploader(rendererUploader(r.renderer));   // after ML-9 (ML.R10): the pack's uploads timed in their frame
    refreshFog();
    applyPicture();                                    // OT.R79: the picture's presentation, then the fit
    const ratio = ratioTargetOf(r);
    if (ratio) adaptiveRatio.start(ratio);             // PAR-12: `./main`'s `created.setPixelRatio(RATIO_CAP)`
    warmThrows();
    warmEffects();                                     // LATER 253: the effects and the scene, as `./main`'s
    warmShadow();                                      // PAR-6: the body's shadow programs, once the renderer is in
  }, (e: unknown) => { console.warn('the match would not draw:', e instanceof Error ? e.message : String(e)); tellReady(false); });

  // ---- the pad (`./main`'s `padFrame`, its game lanes; controller only, OT.R29) ----
  const gamePad = new GamePad({ waitForRest: false, pressClock: () => performance.now() });   // MOVE-S6: the stance press on the game frame
  padFirePressure = () => gamePad.input.firePressure();   // PAD-DS3 part 5: R1's or X's pressure on a pressure pad (`ControllerInput.firePressure`)
  // ACT-3 (research 214 s4, 250 s4): `./main`'s `pads` (main.ts:1101-1114) for its XR-06 cancel -- a Cross held on a lost pad
  // is a cancel, never the release its vanished lanes would read as. Told the same `nav` as `gamePad`, polled first; no
  // toasts (the front end's pad rows are the setup page's). Its window listeners let go at the teardown (`padsOn`).
  const pads = new PadWatch({ connected: () => {}, disconnected: () => {}, cancel: () => { acts.cancel('padLost'); } });   // MP-1: the touch layer's hiding is the frame's (`readsPad`)
  const padsOn: [string, EventListener][] = [];
  const stanceButton = new StanceButton();
  let padMerged: Input = noInput();
  /** SEAT_CLAIM_BUTTONS_ADAPTATION: the R1 button held on the pad or the touch layer this frame (the spectator's claim, `NetPage.spectatorPad`). */
  let claimR1 = false;
  /** What the game's lanes read last frame: the merged input less the lanes the R2 inventory holds (`./main`'s `padGame`). */
  let padGame: Input = noInput();
  let flushed = false;
  /** ACT-3: the menu over the game last frame (the R2 inventory, the Chat menu), for the cancel on its opening (`./main`'s `menuOver`). */
  let menuOver: CancelCause | null = null;
  /** The human's own pad and touch lanes last frame, so the agent's release never lets go of what a person holds. */
  let humanHeld = { fire: false, stance: false };
  const padFrame = (dt: number, now: number): void => {
    if (!attached) return;                             // IP3: no input before attach (the camera held since the mount)
    if (o.settings?.isOpen() && net?.client.state !== 'open') o.settings.interrupt();
    const nav = win.navigator;
    hudEditor?.frame();
    const held = (o.blocked?.() ?? false) || !!hudEditor?.active();
    // LATER 426: the five gating flags each frame; the rest only when the agent's driver reads them (an `observe` step, a
    // status read), at most once a frame -- never on a frame with no agent work (the solo room's `3bf6baa88`, the same audit).
    const gateFlags = normalInput && {
      local: (net?.client ?? o.client!).url === 'loopback:', visible: doc.visibilityState !== 'hidden',
      ready: !gone && !held && !!map && !!net && net.client.state === 'open',
      menu: armory.isOpen() || startMenu.isOpen() || taunts.isOpen() || exchange.isOpen() || throws.inventory.isOpen(),
      armory: armory.isOpen(),
    };
    const agent = normalInput && gateFlags ? normalInput.frame(dt, {
      ...gateFlags,
      read: () => ({
        ...gateFlags, map: map ? { archive: map.archive, path: map.path, name: map.name } : null,
        pose: fly.pose(), feet: walk.feet(),
        equipment: { kit: firearm.kit.state(), weapon: firearm.fire.state(), slots: loadouts.loadout(), armory: armoryPart.state() },
        action: { playerMode: walk.mode(), playing: true, dead: walk.isDead(), locked: walk.isLocked(),
          held: acts.wiring.lifecycle.down(), prompt: acts.bomb.prompt(), holdProgress: acts.bomb.holdProgress(), traversal: traversal.stats() },   // read-only: action() PRESSES
        plant: acts.bomb.state(),
      }),
    }) : noInput();
    // Held (`./main`'s `padFrame` under `loadingJoin.blocked`): no input reaches the camera, and the pad is flushed each
    // frame -- the edges taken against the pad as it is (research 116 R116.13, `./padFlush`), so a button held through
    // the hold is held, not pressed, at its release, and a stick is live at once.
    fly.setInputSuspended(held || (taunts.isOpen() && !taunts.walking()) || exchange.isOpen() || armory.isOpen() || startMenu.isOpen());   // and while a menu holds the pad (`./main`'s `menu`; the START menu's: +0x5e1 bit 7, D:L61999-62000)
    if (held) { throws.inventory.close(); firearm.held(); touch.release(); }   // `./main`'s `padFrame` under the hold: the menu closed, `fire.release()`, `releaseTouch()`
    if (held && acts.wiring.lifecycle.down()) acts.cancel('loading');   // ACT-3: `./main`'s (main.ts:1181) -- a Cross held into the hold let go once
    if (held) startKeys.clear();
    if (held) voice.pad(false);                        // SVC-20b-page (the review's F4): no talk under the hold
    if (!nav) return;
    pads.poll(nav);                                    // ACT-3: `./main`'s `pads.poll` (main.ts:1184) -- a pad gone cancels the hold
    const polled = gamePad.poll(nav);
    matchDiag.pads(gamePad.input.devices, now, held);   // XBOX-DIAG: the pads the match's reader found, and the hold's frames
    const hintChange = padHint.frame(now, gamePad.input.devices.length);   // XBOX-PAD-HINT: shown at 10 s with no pad, hidden at a pad
    if (hintChange === 'show') { matchDiag.input.hintShown = true; showPadHint(doc, () => { padHint.dismiss(); }); } else if (hintChange === 'hide') hidePadHint(doc);
    touch.padConnected(readsPad(gamePad));            // MP-1 (FI.R4): hidden, on its root, while the pad read is a connected one
    if (normalInput) { const own = padInput(polled); humanHeld = { fire: own.fire || touch.input.fire, stance: own.stance || touch.input.stance }; }
    const pad = normalInput ? mergeInput(padInput(polled), agent) : padInput(polled);
    if (gamePad.crouch) pad.crouch = true;
    if (gamePad.prone) pad.prone = true;              // PP-5 (OT.R67): the pad profile's Prone bind
    walk.setStanceMode(gamePad.stanceMode);       // OT.R67: the browser's stance mode (the prone-pop by default)
    walk.setAutomaticStepUp(controllerAutoStepUp());  // AUTO-STEP-UP-SETTING: the owner's setting (on, the original's, by default)
    playOptions.apply(fly, pad);                       // OPTIONS (research 302 §4; `./matchOptions`): the stored pitch, bob and fire-rate swap
    // h59U9CLb (a browser adaptation, off by default; nothing stored, `pad` as it was): the profile's extra binds ORed in
    // after the FIRE RATE swap, so they target actions (`./padExtras`), never while the hold or a menu holds the pad.
    const padMenu = held || armory.isOpen() || startMenu.isOpen() || taunts.isOpen() || exchange.isOpen() || throws.inventory.isOpen();
    Object.assign(pad, gamePad.extras(pad, padMenu));
    matchDiag.gameInput(pad, true);                    // XBOX-DIAG: the game's lanes this frame, with input or not (the trigger: `gameFire`, below, from the merged input)
    if (held || !flushed) {
      exchange.hold(new Set([...padButtonsDown(polled), ...padButtonsDown(touch.pad)]));   // `./main`'s: WEAPON EXCHANGE's edges against the pad as it is; MP-1 F2: the touch pad's too
      armoryPart.stick(polled, new Set(), false);    // AM-2's review F1: the stick armed through the hold, as the buttons' edges are -- no flick at the release
      exchange.stick(polled);                        // EXCHANGE-STICK (the owner's ruling 2026-11-12, an adaptation): read through the hold, no push at the release
      ({ merged: padMerged, game: padGame } = flushedPad(touch.input, pad));
      // `./main`'s: a button a screen took before the hold is still owned -- the baseline holds it as released.
      padMerged = exchange.input.frame(padMerged, false);
      padGame = exchange.input.frame(padGame, false);
      if (held) firearm.holdLevel(padMerged.fire);   // RAISE-1577: this frame's merged R1 level kept through the hold (`./main` :1747's)
      fireModeInputFor(lanes).flush(padGame.fireMode);   // PAR-22: the fire-mode button flushed with it (FUN_002dba60, research 254 s4)
      gamePad.flushExtras();                           // h59U9CLb: no combo spans the flush
      flushed = !held;
      if (held) { claimR1 = false; return; }
    }
    const down = new Set([...padButtonsDown(polled), ...padButtonsDown(touch.pad)]);   // MP-1 (FI.R3): the touch pad's buttons are a pad's
    claimR1 = down.has('R1');                          // SEAT_CLAIM_BUTTONS_ADAPTATION: R1 itself, whatever the layout's lanes
    const padIn = damagePanelFrame(hud, net, down, mergeInput(touch.input, pad), scoreboardKeys.hold(), promptDeviceOf(pads.count(), 'pad'));   // WM-13 (a browser adaptation): `./main`'s; LATER 2020: Tab + D
    matchDiag.gameFire(padIn.fire);                    // I-4 (an instrument): the trigger as merged with the touch screen's, once a frame
    o.settings?.frame(now, down, polled, touch.pad);
    const edges = exchange.edges(down);               // `./main`'s: the buttons pressed this frame; the menu's context kept current
    exchange.stick(polled);                           // EXCHANGE-STICK (the owner's ruling 2026-11-12, an adaptation): open, the left stick a d-pad press
    // TAUNTS (`./matchTaunts`, research 301 §7): open, the Chat menu holds the pad -- the game's lanes take nothing.
    if (startKeys.take()) down.add('Start');   // BXR-2: this menu alone receives the keyboard press
    const start = startMenu.pad(down, padIn, dt);   // MATCH-01: the START menu first; up, the pad is its own
    matchAbort.frame(dt);
    const chat = taunts.pad(start.held, start.input);   // PAR-5: the touch lanes merged with the pad's (`./main`'s `input`)
    voice.pad(chat.talk);                              // SVC-20b-page: the talk input's flag (W20.R9)
    // PAR-1: `./main`'s `menu` -- the Chat menu, else the ARMORY open (PAR-2: the pad is its; no button opens it, the
    // owner's ruling of 2026-10-02), else WEAPON EXCHANGE (closed, R2 opens it dead; open, the pad is its, HUD mode 1);
    // its ownership before R1, the R2 inventory and the lanes (research 300 §3).
    armoryPart.stick(polled, edges, !(start.owns || chat.owns));   // AM-2 (research 340 §2): the ARMORY's dialog takes the stick's flick, as the original's (read before the press: F2)
    const menu = start.owns || chat.owns || (armory.isOpen() ? armory.pad(edges) : exchange.pad(edges));
    if (menu || throws.inventory.isOpen()) normalInput?.cancel('A normal menu owns the input');
    const input = exchange.input.frame(chat.input, menu);
    // WM-STICK (OT.R130, `./menuStick`): the Circle pop-up's guard leaves a moving player his stick -- the move pair on past
    // the ownership, the camera not suspended for the menu.
    // The look pair too (`stickWalk`): the controller's ruling under OT.R130 (2026-11-15), the owner's to overturn -- walking
    // under the guard, the right stick looks as with no pop-up open; a departure (the original blocks both sticks, rig read). Axes only.
    if (chat.walk) Object.assign(input, stickWalk(chat.input));
    feedCamera(fly, input, () => !!net?.spectatorCamera());   // PF-31: Triangle the spectator's while the pad is (`./matchCore`)
    const walking = walk.mode() === 'walk';
    // R1, then the R2 inventory (`./main`'s: it reads the merged lanes' edges and hands the game the input less the lanes
    // it holds), then the game's lanes in the player update's order (`./matchLanes`, `FUN_00594cf0`): the jump, the
    // shoulders (the slots the inventory's binds hold), the zoom, the fire mode, the reload, the stance.
    // Research 451 §4, §6: `./main`'s -- on the clear's reach (walking, no menu, the walk unlocked and alive, no turret held,
    // the mouse not captured, no throwable or launcher up: the hands' trigger, unread) the trigger the merged lane less a
    // refused open's clear (`InventoryMenu.triggerFeed`, read before its `frame`); off it the merged lane exactly as before.
    const reach = !menu && walking && !walk.isLocked() && !walk.isDead() && acts.turrets.mounted() === null && !fly.isLocked()
      && !throws.grenade.equipped() && !throws.rocket.up();
    const fed = throws.inventory.triggerFeed(padMerged, input, reach);
    if (!reach) firearm.triggerLane(padMerged, input);
    else if (fed !== null) firearm.trigger(fed);
    if (!walking && throws.inventory.isOpen()) throws.inventory.close();
    const game = menu || !walking ? input : throws.inventory.frame(padMerged, input, dt, frameTime.real());   // PAR-34: its idle close in real time
    // ACT-3: `./main`'s XR-06 edge (main.ts:1229-1231) -- the ARMORY's or a menu's opening (WEAPON EXCHANGE, the R2
    // inventory, the Chat menu) cancels the action button's hold before the lanes, so the Cross it takes over is no release.
    const over: CancelCause | null = armory.isOpen() ? 'armory' : menu || throws.inventory.isOpen() ? 'menu' : null;
    if (over && !menuOver) { acts.cancel(over); stanceButton.reset(); }   // as the R2 inventory's `onOpened`: no tap or hold carried over
    if (pad.stance && !game.stance && gamePad.cancelStancePress()) delete game.stancePress;   // OT.R107: a Triangle a menu took is no pressure press, now or late
    menuOver = over;
    fly.setInputSuspended(menu && !chat.walk);         // this frame's menu, as `./main` suspends on its `menu` (WM-STICK: not the guard's walk)
    walk.holdForMenu(menu || throws.inventory.isOpen());
    playerLanes(lanes, padGame, game, frameTime.real(), { walking, menu, runAndTalk: startMenu.runAndTalk() });   // PAR-24: the timed holds in real time
    padMerged = input;
    padGame = game;
    touch.endFrame();                                  // PAR-5: the touch lifts read this frame let go for the next
    hud.setKeepClear(keepClear.get());                 // OT.R82: the message panel kept off the touch controls (`./hudMessagePanel`)
    acts.wiring.endFrame();                            // ACT-3: `./main`'s (main.ts:1246) -- a release the walk never asked about dropped
  };

  /** PAR-24 (research 252): the frame's real seconds, read once a frame; the timed rules count them, the simulation the clamped step. */
  const frameTime = new FrameTime();
  // CPS H9 (a dev instrument): CPS H9, 2026-11-03T01:58Z: calls 0 between frames; charShadow 0.15% with the skip in.
  // three's `info.autoReset` zeroes the frame's counts at an animation frame's start, and the live scene's read between
  // frames saw them zeroed (`./renderStats`, the header). The hook's gate -- the dev panel's switch, `./source` `devSwitches`' `tools` asked direct (`./devTools`
  // reaches the shell's fly gate, PAR-17) -- and the last frame's counts, snapshotted at the frame's tail below.
  const devStats = import.meta.env.DEV && devSwitches(win.location?.search ?? '').tools;
  let lastDraws: FrameCounts | null = null;
  let lastOverlays: number | null = null;             // CPS H10 (a dev instrument): the effect-light overlays shown at the frame's tail
  let lastOverlaysCulled: number | null = null;       // CPS overlay cull (a dev instrument): of those, the ones the frame's render left out
  let gpuTimer: GpuTimer | null = null;                // CPS GPU time (a dev instrument): three's timestamps resolved at the frame's tail, the last kept
  // FRAME-LOOP-GUARD (LATER 859, `./frameGuard`; a browser adaptation): the frame's body is `step` -- true asks for the
  // next frame -- run through the guard, so a throw inside it (shadow's X3: a failed WebGPU upload out of the render)
  // costs that frame, not the match; after a few throwing frames in a row the Reload notice shows.
  const glowHoldXbox = pageDeviceClass() === 'xbox';   // LATER 938: read once a mount (the class is memoised a page load)
  const step = (now: number): boolean => {
    if (gone) return false;
    const workFrom = globalThis.performance?.now() ?? now;   // LATER 1327 (b): the frame's main-thread work, from here
    packOverlay.refresh();                             // WM-PACKS-CHIP: the page's chip, or none while this match's HUD draws it
    const dt = Math.min(frameTime.frame(now), 0.1);   // a backgrounded tab must not teleport the camera (PAR-24: the real seconds kept)
    if (fitSinceFrame) { fitSinceFrame = false; drawGate.restart(); }   // LATER 1321: a resize since the last frame is drawn over now
    const drawFrame = drawGate.shouldDraw(now);        // VS-4: the frame cap's gate -- the draws below wait for it, nothing else
    // B1-RATIO-ORDER: the held resolution step, put on only in a frame that draws, before its draw -- a resize clears the
    // canvas, so one in a frame the cap skips (Lite's 30, the Xbox's Automatic) would leave it empty (the review's finding 1).
    if (drawFrame) ratioDefer.apply(ratioTargetOf(renderer));
    // (`hud.render` also runs `hud.step`: its clocks count real time from its last call, so a skipped frame loses none; only the screen reads that state)
    padFrame(dt, now);
    firearm.beforeMove();                              // the bob (states 1-3)
    fly.update(dt);
    traversal.input();                                 // ACT-1: `./main`'s research 86 -- the peek held (the pad's lean lanes)
    net?.trigger(firearm.fire.triggerHeld() || acts.triggerHeld());   // LATER 347: `./main`'s -- the trigger the frame's commands carry, before the walk builds them
    walk.frame(dt);
    const walking = walk.mode() === 'walk';
    firearm.gunFrame(dt, walking);                     // the view tick, the bloom, the zoom and its FOV, the lens
    throws.poseFrame(dt);                              // the throw clip's `throw_whoosh` (`./matchThrow`)
    firearm.kitFrame(dt, walking);                     // the kit's swap and mounts
    play.frame(dt, walk, fly.camera, frameTime.real(), net ? corpseShownS(net.roomRules(), 'own', net.waitingRoom(), net.ownDeathAlpha()) : Infinity, net?.ghost() === true);   // PAR-34: the rifle's lowering countdown in real time; PAR-91: `./main`'s -- the own corpse by the room's rules (the welcome's); NU-11b H2: a ghost's own body unseen
    firearm.beforeNet();                               // the dead's held trigger let go before the net's frame, as `./main`'s frame
    remote.setListener(net ? walk.feet() : null);      // PF-25 (research 219 §4): the others' footfalls, the nearest three
    net?.frame(dt, fly.camera, firearm.fire.triggerHeld() || acts.triggerHeld(), frameTime.real());   // ACT-1: `./main`'s -- the turret's trigger too (PAR-34: a rescued hostage's fade in real time; NU-4: a corpse has none -- was: the bodies' fades)
    acts.followNet();                                  // ACT-1: `./main`'s fix round -- a reconnect's new client followed at once
    exchange.frame();                                  // PAR-1: `./main`'s -- WEAPON EXCHANGE's context kept current
    if (attached) { touch.weaponsFrame(); touch.pageState(walking, taunts.isOpen()); }   // PAR-5: INV with the dead's prompt; the layer's walk and Chat menu (IP3: the layer's from attach)
    doors.frame(dt);                                   // ACT-1: `./main`'s DOORS -- the room's swings
    gates.frame(dt);                                   // MAP-07: `./main`'s gates -- the room's slide
    cranes.frame(dt);                                  // Chain Reaction: `./main`'s hooks
    fly.setMount(acts.turrets.mountRates());   // a held gun turns at its own rates (`./look` `MountRates`)
    acts.turrets.frame();                              // ACT-1: `./main`'s MAP-10b -- the held turret's look clamped, every occupied gun turned
    fly.camera.updateMatrixWorld();
    world?.world.setCamera(fly.camera.position.toArray(), fly.camera.matrixWorld.elements);   // LATER 951 / 1183: ./main's -- the camera and its turn
    world?.world.step(dt);                             // SUP-02: the world's running scene programs (./main's `pageWorld?.step(dt)`)
    firearm.fireFrame(dt, walking);                    // the fire's rate and reload
    acts.turretFrame(frameTime.real(), walk.isDead());   // PAR-24: its cadence in real time; ACT-1: `./main`'s MAP-10b -- the turret's trigger let go off it or dead; its rounds
    firearm.effectsFrame(dt, fly.camera, !!renderer && drawFrame); // effects tick every frame; particle draw buffers only for a draw
    fly.camera.updateMatrixWorld();
    sound.frame(fly.camera, walk.gameCamera());        // the game's listener is the camera (0x48dd40; #479: the game's); the reverb, the beds
    const glow = throws.frame(dt, frameTime.real());   // the throws, the launcher, the flashbang's wash (`./matchThrow`; PAR-34: the timed rules in real time)
    renderer?.setGlow?.(glow);                         // and its glow for this frame's render
    if (throws.grenade.flashInAir()) (renderer as { promoteGlow?: () => number } | null)?.promoteGlow?.();   // WM-17 (LATER 772): `./main`'s twin
    // LATER 938 (`./glowHold`): on the Xbox class the glow twin's prepare compiles wait while the player is in play, until a
    // flashbang is in the air (released before WM-17's promotion next frame) or an idle point: dead, spectating, or between
    // rounds (the round screens up, `NetPage.screenUp` -- the review's F2: a survivor is alive through the round's end).
    (renderer as { holdGlow?: (held: boolean) => void } | null)?.holdGlow?.(glowHeld({
      xbox: glowHoldXbox, playing: walk.mode() === 'walk' && !walk.isDead() && (!net || (net.client.role === 'player' && !net.screenUp())), flashInAir: throws.grenade.flashInAir(),
    }));
    view?.frame(fly.camera, dt, firearm.renderView());   // PF-29: ./main's twin (the zoom's render view; PV-7b: the watched player's while the view is drawn)
    fly.camera.updateMatrixWorld();
    // LATER 129 (PAR-48c, issue #138): the frame's game state runs each frame, as `./main`'s, and only the drawing waits
    // for the renderer (a WATCH GAME page's can come late: WebGPU's adapter request, LATER 128) -- in `./main`'s order:
    // the render, the spectator's pad, the view (PAR-48c's review F1: the pad's change is this frame's), the hostages,
    // the slide's loop, the HUD's render.
    // LATER 415 / 489: the renderer's region gate before the frame's render (LATER 489's review, F1): the shown
    // body's floor, every body's zone (a hostage's too), the eye (`./regionCull`); then the bodies drawn by it.
    const gateGrid = walk.grid();
    if (net && gateGrid) {
      regionCull.frame(gateGrid, {
        viewed: walk.feet(), eye: walk.lookAim()?.eye ?? null, spectator: net.client.role === 'spectator',
        bodies: remote.ids().map((id) => ({ id, feet: remote.feet(id) })),
      }, !!renderer && drawFrame);                                // TAG-GRACE: only a drawn frame moves the tags' verdicts
    }
    remote.applyZoneGate(net && gateGrid ? (id) => regionCull.drawn(id) : null);
    view?.setRegionMask(net && gateGrid ? regionCull.mask : null);   // SCENE-REGION-GATE (research 436 s10): ./main's -- the held sky by the same mask; none framed, nothing gated
    // XBOX-WARM (`./firstFrameHold`; product track): after the attach and before the first world frame, behind the loading
    // screen, the world is drawn only once the compiles already asked for of `prepare` (a late joiner's bodies) are in.
    // Never before the attach, and stage 1's `readyDraws` below counts as before (`worldReady`): the prepared report, and so
    // the room's `loaded`, do not move (LOAD_REPORT_AT_PREPARED_READING, `./lobbyMatch`).
    const drawWorld = drawFrame && !!renderer && firstHold.drawWorld(now, { firstDrawn: firstDrawn || !attached, compilesBusy: renderer.compilesBusy?.() ?? 0 });
    if (renderer && drawWorld) {
      if (shadowsOn) shadow.frame(shadowRendererOf(renderer), scene, ownBody.view()?.group ?? null);   // PAR-6: `./main`'s line before the world's render; CPS-4a: not while Shadows are off
      forgeLighting?.update([scene], o.forgeLighting!);
      renderer.render(scene, fly.camera);
    }
    // BLACK-GAP: frames rendered with the world in and its scene compiled (or no warm to wait for); the second's end is the gate.
    // IP3: the hand-off's counted from its attach (frames on the shown canvas); stage 1's (`readyDraws`) from the mount.
    const worldReady = drawFrame && worldIn && !!renderer && (!map || !renderer.warm || sceneWarmedFor === map);   // VS-4: a drawn frame only
    const worldDrawn = worldReady && drawWorld;        // XBOX-WARM: a held frame is not drawn
    // (VS-4: under a cap `first-frame` and `tellReady` come an animation frame or so later -- they mean "drawn twice")
    if (!firstDrawn && attached && worldDrawn) worldDraws++;
    if (!readyTold && worldReady) readyDraws++;        // XBOX-WARM: not held -- stage 1's report keeps its time
    const firstWorldFrame = !firstDrawn && worldDraws >= 2 && !packHold.hold(now, packs.busy());   // B-48: behind the loading screen while the pack applies
    net?.spectatorPad(padMerged, claimR1);             // PF-31: ./main's twin
    const spectating = spectatorHudView(net, walk, undefined, exchange.device(), (id) => itemIcon(loadouts.tables(), id), seatClaimDeviceOf(pads.count(), exchange.device(), import.meta.env.DEV, attached && touch.touchShown()));   // LATER 118: the dead's help lines on the prompt's own device (./matchExchange); LATER 117: the watched teammate's held icon
    hud.setSpectator(spectating);                      // PAR-48: ./main's twin (research 282)
    // SEAT_CLAIM_ADAPTATION: the claim's line drawn with its control (`at`: R1's place in it; a held seat's line has none) --
    // a touch screen is shown the R1 it names (`./matchTouch` `claimShown`)
    if (attached) touch.claimShown(!walking && spectating?.claim !== undefined && spectating.claim.at >= 0);
    if (renderer) {
      const scoreboard = (walking || spectating !== null) && (padMerged.scoreboard || scoreboardKeys.held());   // research 87 §12: SELECT held; PAR-48: a spectator's too
      firearm.aimReticle(dt);
      // The tactical map: `./main`'s, mounted only for a keyboard page (`kbm`, the Forge's Play: M); shut off the walk.
      if (tacMap && !walking) tacMap.setOpen(false);
      tacMap?.frame(dt);
      if (drawFrame) firearm.showReticle(renderer.renderer, walking, tacMap?.isOpen() ?? false, scoreboard, spawned);   // PAR-94 B2: none before the seat's spawn; VS-4: drawn with the frame
      hud.setScoreboard(scoreboard);
      // PAR-94 B2: no HUD before the room's spawn of the seat (was: `hud.setVisible(walking)`, the default kit drawn from the mount).
      hud.setVisible(walking && spawned);
      packHudUp = matchHudUp(walking && spawned, spectating !== null); packOverlay.refresh();   // WM-PACKS-CHIP review F2: dead, spectating or held too
      { const own = ownHudName(net); hud.setPlayerName(own.name, own.tag); }   // NU-9 N1 (research 327): the walker's own name and tag, apart
      traversal.hudFrame(hud);                         // ACT-4: `./main`'s research 86 -- the ladder slide's icon on a ladder
      acts.bomb.hudFrame();                            // ACT-1: `./main`'s XR-06 -- the bomb's compass marks and the fuse in the timer's place
    }
    hostages.frame();                                  // ACT-5: `./main`'s HX-4a line -- the hostage order offered afresh this frame
    if (renderer) {
      traversal.effectsFrame();                        // ACT-1: `./main`'s research 86 -- the water's ripples (PAR-10: on the firearm's effects)
    }
    traversal.soundFrame();                            // PAR-89: `./main`'s -- the slide's loop held for the slide clip (research 305 s3)
    if (renderer) {
      firearm.feedHud(walking, {                       // ACT-4: `./main`'s -- the weapon box and the readouts, with the action slot's two feeds
        climb: traversal.hudClimb(),                   // research 86: the ledge's climb prompt
        nearby: acts.prompt(walking),                  // XR-06: the action context's prompt, in the picker's order (`./matchActions`)
      });
      {                                                // MATCH-05: `./main`'s -- the voice element and the hud_talk mark (note 227 §2)
        const page = net;
        const vf = page ? voiceHudFrame(voiceEl, performance.now() / 1000, {
          voice: shownVoice(voice.state()), self: { id: page.client.id, team: page.client.role === 'player' ? page.client.team : null },
          rows: page.rows, spectators: hud.spectatorCount(), nameOf: (id) => page.displayNameOf(id), clanOf: (id) => page.client.clans.of(id),   // AD-13
          at: (id) => remote.feet(id), own: walk.feet(),
        }) : null;
        hud.setVoice(vf?.view ?? null);
        hud.setTalkMarks(vf?.marks ?? []);
        hud.setInfoNumber(page ? validClientCount(page.rows, hud.spectatorCount()) : null, page?.client.sessionMaster === true);   // HUD-ALIVE B: the consoles' count, "%d" / "%dm"
        hud.setCommandMenu(attached && taunts.isOpen());   // NU-9 T3: the Chat menu open hides the tags' texts (D:L56617-56623); IP3: none before attach
        // LATER 415: the tags read the region gate framed before the render (`./regionCull`).
        const tagGrid = walk.grid();
        hud.setTeamTags(page ? teamTags({ ...teamTagInput(page, remote, fly.camera, shownVoice(voice.state()), tagGrid ? (id) => regionCull.tagDrawn(id) : undefined), original: hud.teammateNamesOriginal() }) : null);   // NU-9 T4 (research 329); LATER 671
      }
      hud.setHostageMarks(net?.hostageMarks(map?.ai, map?.forgeZoneMarks) ?? []);   // ACT-5: `./main`'s HX-5 line -- the hostages' and the zones' compass marks
      if (drawFrame) hud.render(renderer.renderer);   // VS-4: the frame cap's gate
    }
    // PAR-2: `./main`'s -- the ARMORY's scripts stepped, pulled out 5 s before the next round (popup 47), drawn over everything.
    if (drawFrame) armoryPart.frame(dt, renderer?.renderer ?? null); else armoryPart.frame(dt, null);   // VS-4: its scripts every frame, its draw with the frame's
    if (import.meta.env.DEV && devStats && renderer?.renderer.info) lastDraws = frameCountsOf(renderer.renderer.info);   // CPS H9: after the frame's last render (the armory's), its counts copied
    if (import.meta.env.DEV && devStats) lastOverlays = frameOverlaysOf(firearm.effects.lights); if (import.meta.env.DEV && devStats) lastOverlaysCulled = frameOverlaysCulledOf(firearm.effects.lights);   // CPS H10: the overlays the frame drew from (a state: `./renderStats`); the overlay cull: of those, the ones its render left out
    if (import.meta.env.DEV && devStats && renderer) (gpuTimer ??= new GpuTimer(renderer.renderer as unknown as TimestampRendererLike)).frame();   // CPS GPU time: the frame's passes resolved, never awaited
    // B1-RATIO-ORDER: the step is decided here, after the draw, and held to the next frame's start (`ratioDefer`): a resize
    // now would clear the frame just drawn and present it empty (the black flicker).
    matchDiag.frame(now);                              // XBOX-DIAG: the ring's sample every 2 s, the input report at 45 s
    if (adaptiveRatio.frame(frameTime.real(), now, ratioDefer.wrap(ratioTargetOf(renderer)), (o.blocked?.() ?? false) || picture === 'ps2')) fpsReadout?.tick();   // PAR-12: `./main`'s frame tail; the PS2 frame's size is the point; cq41E0VR's readout on its tick
    if (attached) perfPhases.frame(now, frameTime.real() * 1000, (globalThis.performance?.now() ?? now) - workFrom);   // LATER 1327 (b)
    pageFrameSampler().frame(frameTime.real() * 1000, 'match', renderer, canvas, map, net);   // CPS-5 (a browser adaptation): the performance line's sampler, the frame's real ms
    // A browser adaptation with no original (`./frameSampler` `MatchFrameRecord`): the match's own frame record, begun at the
    // later of its first world frame and the seat's spawn (a match with no room has no spawn to wait for) -- the frame's
    // real ms, its main-thread work, and whether the world was drawn (a frame cap skips draws). It reads the page only.
    if (!frameRecordOn && firstDrawn && (spawned || !net)) { frameRecordOn = true; pageFrameSampler().matchStart(); }
    else if (frameRecordOn) pageFrameSampler().matchFrame(frameTime.real() * 1000, (globalThis.performance?.now() ?? now) - workFrom, drawWorld);
    if (autoProbe && videoV2.get().preset !== 'auto') { autoProbe.dispose(); autoProbe = null; }   // VS-10 F2: Automatic left -- the probe fed nothing more
    if (autoProbe && firstDrawn && worldDrawn && picture !== 'ps2' && !(o.blocked?.() ?? false)) autoProbe.frame(frameTime.real() * 1000, (ratioTargetOf(renderer)?.pixelRatio() ?? 0) >= adaptiveRatio.ratioCap());   // VS-7: drawn frames only, after the first world frame -- `worldDrawn` waits for the scene's warm (`warmEffects`) only, not `warmThrows` / `warmShadow` (review F1)
    if (firstWorldFrame) { firstDrawn = true; markLoad('first-frame'); loadOver = true; sound.audio.endLoad(); o.firstFrame?.();
      // The experiment's memory trace (an instrument), after the frame's own work so the source pin on this block reads it whole.
      noteXboxMemory('match-first-frame', { worldPresent: map !== null, backend: renderer?.backend, width: canvas.width, height: canvas.height }, map === null);
    }   // BLACK-GAP (`./loadingHold`): the front end's loading screen let go
    if (readyDraws >= 2) tellReady(true);             // IP3: stage 1's end -- the same gate, "prepared" as `firstFrame` means drawn
    if (gone || (!attached && readyTold)) return false;   // IP3: a prepared match's frames stopped until its attach
    return true;
  };
  const frameGuard = new FrameGuard();
  const frame = (now: number): void => {
    frameId = 0;
    if (frameGuard.frame(() => step(now), () => !gone && (attached || !readyTold))) frameId = win.requestAnimationFrame(frame);
  };
  frameId = win.requestAnimationFrame(frame);

  // CPS (the dev instruments below, a development build's only under `devStats`): IP3 makes the hook at attach
  // (`attachTo`), so they are gathered here and spread into it there.
  const devHook: Pick<MatchWindowHook, 'renderStats' | 'shadowStats' | 'seatState' | 'gpuStats'> = {};
  // CPS H9, 2026-11-03: the match's draw count unread -- only the test room's hook had it (532 calls a frame on MP2, 834 on
  // MP6, the room empty) while the 16-seat live Frostfire cell spent 47-51% of its main thread in the draw submission.
  // `./main`'s PRF-4 line on the match's renderer, under the same gate (`./devTools`' switch is `./source`'s `tools`,
  // asked here direct: `./devTools` reaches `./flyAccess`, the shell's, PAR-17); the live scene reads it (`tools/perf/cpf/liveRun.ts`).
  // CPS H9, 2026-11-03T01:58Z: the counts read between frames were the reset ones (calls 0, triangles 0), so the render
  // counts are the last frame's as its tail snapshotted them (live until a frame has drawn); and the own shadow's drawn /
  // skipped counts beside (charShadow 0.15% with the skip in, the seat moving).
  if (import.meta.env.DEV && devStats) devHook.renderStats = () => { const info = renderer?.renderer.info; return info ? renderStats([['match', { info }]], [lastDraws], lastOverlays, lastOverlaysCulled) : null; };
  if (import.meta.env.DEV && devStats) devHook.shadowStats = () => shadow.shadow.stats();
  // CPS cell-alive, 2026-11-03: the seat's state beside, read once a second by the live scene (`tools/perf/cpf/liveRun.ts`)
  if (import.meta.env.DEV && devStats) devHook.seatState = () => {
    const spectator = !net || net.client.role !== 'player', mode = walk.mode(), dead = walk.isDead();
    return { alive: !spectator && mode === 'walk' && !dead, dead, spectator, mode };
  };
  // CPS GPU time (CPS.R9's GPU column): the last resolved frame's GPU ms, read by the live scene beside the others
  if (import.meta.env.DEV && devStats) devHook.gpuStats = () => gpuTimer?.stats() ?? null;

  // IP3: one teardown -- a mount's `close` and `release`, and a prepared match let go before its attach (`drop`): what was
  // never attached (the hand-off's parts, its hook) is skipped, all the rest let go the same way.
  const teardown = (): void => {
    lostLeave?.(); lostLeave = null; releaseSeatKeep();   // LATER 896 (review F2, F3): first; its notice goes too
    noteXboxMemory('match-teardown');
    normalInput?.end('The private match ended');
    gone = true;
    beaconMatchEnded({ seats: net?.rows.length ?? null, map: map?.archive ?? null, scaleAtEnd: ratioTargetOf(renderer)?.pixelRatio() ?? null, video: videoAtStart, phases: perfPhases.summary() });   // CLIENT_ERROR_BEACON_ADAPTATION: no elapsed outside a match; VS-8: the match's perf report; VS-10 F3: the mount's video
    if (attached) { matchDiag.end(globalThis.performance?.now() ?? 0); setInputPhase('menu'); }   // XBOX-DIAG: the input report if it never went; the menus' counts again (review F5: never a prepared match's that never attached)
    offRounds(); offRounds = () => {};                 // I-4: the round subscription let go with the match, so a later mount counts only its own
    if (attached) { padHint.end(); hidePadHint(doc); }   // XBOX-PAD-HINT: never past its match (the notice is the page's: never a prepared match's teardown)
    noBackend?.(); noBackend = null;                   // NO-BACKEND-NOTICE: its timer and its notice end with the match
    creationError.stop(); freshDraw?.stop();           // MATCH-RENDERER-RETRY: the listener, and a retry's canvas and its context
    tellReady(false);                                  // IP3: a prepare still waiting on this mount ends with it
    offHeard();
    offPicture();                                      // OT.R79: the picture no longer followed
    offShape();                                        // VIDEO-SHAPE: nor the shape
    offSaturation();                                   // LATER 1899: nor the saturation
    if (map) setMapInPlay(null);                       // LATER 1666: no map in play, the per-map brightness neutral
    void packs.dispose(); hdPack = null;               // B206 ML-3: the pack's originals back before the world goes
    packOverlay.dispose(); offPackChip(); offPackDiag();              // ML-4: the overlay off the page with the match; WM-PACKS-CHIP: the HUD's feed with it
    offDetailDistance();                               // PF.R60: nor the detail distance
    offVideo();                                        // CPS-4a: nor the video settings
    offFiltering();                                    // VS-6: nor Texture filtering, and the page's sampling let go
    if (anisotropic && anisotropyHolder === mountToken) { anisotropyHolder = null; setWorldAnisotropy(false); }   // review F2: only the holder clears it
    offVideoV2();                                      // VS-4: nor the frame cap and the overlay's mode
    offTierFilter();                                   // VS-5: nor the tier and the colour filter
    colourFilter(canvas, 'off');                       // VS-5 review F2: a caller's canvas keeps no matrix after the match
    autoProbe?.dispose();                              // VS-7 review F1: the probe's page-hidden listener let go
    offRenderScale();                                  // RENDER-SCALE-LINE: the report's line back to no match
    doc.removeEventListener('visibilitychange', onPageShown);   // RENDER-SCALE-RETURN: the page-shown listener let go
    doc.removeEventListener('visibilitychange', onPageHidden);   // HS-074: and the page-hidden one
    canvas.classList.remove(PICTURE_PS2_CLASS, SHAPE_43_CLASS, MATCH_CANVAS_CLASS);   // the canvas's own classes only: the body's are never touched
    if (import.meta.env.DEV && attached) {             // IP3: the hook is the attached match's
      delete (win as unknown as Record<string, unknown>)[MATCH_WINDOW_HOOK];
      delete (win as unknown as { __crane?: unknown }).__crane;
    }
    hear?.(); hear = null;
    if (frameId) win.cancelAnimationFrame(frameId);
    frameId = 0;
    acts.unlock();                                     // ACT-1: `./main`'s -- the closed client gave the walk back unlocked (`NetClient.release`)
    acts.follow(null);                                 // ACT-1: `./main`'s wave 4 -- the pages back to no room: no bomb, no turret held
    acts.dispose();                                    // the window's blur listener let go
    drops.reset();                                     // PAR-4: `./main`'s map left -- the room's drops off the scene
    for (const [type, fn] of padsOn) win.removeEventListener(type, fn);   // ACT-3: the pad watch's two
    unwatchViewport();                                 // PAR-12: the resize, the visual viewport's and the rotation
    walk.unbindKey();
    startKeys.unbind();
    scoreboardKeys.unbindKey();
    kbmOff();                                          // OT.R114: the test room's keys on a `kbm` page, let go
    forgeLighting?.dispose();
    fly.dispose();
    remote.clear();
    ownBody.reset(null);
    if (view) { scene.remove(view.group); view.dispose(); view = null; }
    if (o.extraWorld) scene.remove(o.extraWorld);     // LATER 456: off the scene with the match; the caller disposes it
    world = null;                                      // MATCH-GAPS: the page's world let go (C4 none from here)
    hostages.reset();                                  // ACT-5: `./main`'s at `connectNet` -- nothing offered from the room left
    hudEditor?.dispose();
    hud.dispose();
    throws.dispose();                                  // MATCH-THROW: off the scene, its listeners, the flash's wash, the menu
    if (attached) taunts.dispose();                    // TAUNTS: the menu closed, its held buttons and the heard list gone
    o.settings?.interrupt();
    if (attached) startMenu.dispose();                 // MATCH-01: the START menu closed, the HUD's hides lifted
    fpsReadout?.dispose();                             // cq41E0VR: the SHOW FPS readout off the page (made at attach)
    matchAbort.reset();
    chat.dispose();                                    // TACTICAL ORDERS and MESSAGES: the map's records and the heard list gone
    typed?.dispose();                                  // KEYBOARD-WHISPER: the text line's keys let go
    exchange.dispose();                                // PAR-1: the window's blur listener let go, the menu closed for good
    if (attached) { touch.dispose(); touchTaps.abort(); offTip(); }   // PAR-5: the layer's listeners, its classes and its built markup gone
    if (attached) keepClear.dispose();                 // OT.R82
    armoryPart.dispose();                              // PAR-2: closed without a `ready` on the client handed back, the view freed
    if (attached) voice.dispose();                     // SVC-20b-page: the talk let go, the microphone's track stopped (constraint 6)
    firearm.dispose();
    shadow.dispose();                                  // PAR-6: the shadow's silhouette and map freed, none on the receivers
    sound.dispose();                                   // MATCH-SOUND: the ears, the cues, the map's banks and beds
    o.audio?.release();                                // the match's output off the menus' context
    canvas.removeEventListener('mousedown', onMouseDown);
    if (renderer) {
      const r = renderer;
      r.renderer.dispose?.();
      // The context let go now, not when the collector finds the canvas (the review's F3): WebGL2's, the only one a
      // page can drop by hand; a WebGPU device ends with the renderer's own dispose. The canvas that drew -- after a
      // retry the fresh one: the refused first canvas has no context to lose (the batch review's F1).
      if (r.backend === 'webgl2') loseWebgl2(drawn);
    }
    renderer = null;
    packFrames.setUploader(null);
    net = null;
    if (own) canvas.remove();
  };

  // SVC-19 (research 266 §3.3): the round's frame drains the lobby server's queue onto the HUD's message window.
  const roundChat = mountRoundChat({
    hud, external: () => externalWhispers(o.externalWhispers?.()),
    names: () => net?.rows.map((r) => r.name) ?? [],
  });

  /**
   * IP3 stage 2 (`PreparedMount.attach`): the hand-off's options in (the same object as stage 1's, typed whole from here),
   * the canvas shown in the hand-off's target, and the hand-off's parts made and the input bound, in the order the mount
   * always made them -- the private input port, the walk's keys, the HUD's set-up read, the round screens' ARMORY read,
   * the scoreboard's keys, the client heard (the events kept for the replay), TAUNTS on the lobby's talk input, the START
   * menu on the session's options, the voice client, the fire's keys and the mouse's zoom, the pad's watch, the touch
   * layer and the phone's tip, the stored OPTIONS, the hook (its count of the client's events), the keyboard's text line
   * -- then the map's sound and HUD lines `place` left for this, the seat's side read again, and `join()` once the world
   * is in. Nothing of stage 1 runs again: no second `place`, renderer or warm.
   */
  const attachTo = (into: HTMLElement, o: MatchMountOptions): MountedMatch => {
    if (own && canvas.parentNode !== into) { into.append(canvas); if (freshDraw) canvas.after(freshDraw.canvas); }   // MATCH-RENDERER-RETRY: a retry's canvas goes with it, over it
    if (first.hidden) canvas.style.visibility = '';    // shown, as the mount's own canvas is
    // Each in the order the mount always made it (the window's listeners among them): the input from here, not before.
    const normalInput = o.client.url === 'loopback:' ? o.normalInput : undefined;
    // Browser adaptation. Install before the game's capture listeners, only after entering a match.
    if (o.client.url !== 'replay:') {
      const editor = hudEditor = mountHudEditor(canvas, {
        shortcutTakes: e => scoreboardKeys.takes(e) || startKeys.takes(e),
        available: () => attached && !gone && !o.blocked?.() && !menuHolds() && !o.settings?.isOpen()
          && (net?.client ?? o.client).state === 'open' ? hud.editableFrame() : null,   // LATER 2923: the page's client, a reconnect's new one
        preview: prefs => hud.customize(prefs),
        suspend: () => fly.setInputSuspended(true), resume: () => fly.resumeHudPointer(),
      });
      gamePad.input.editorActive = editor.active;
      gamePad.input.editorPad = editor.pad;
    }
    if (o.normalInput && !normalInput) o.normalInput.end('Only a private loopback match accepts this input port');
    walk.bindKey(win as unknown as EventTarget);
    // NU-9 (c) T4 (research 329 §1.8): TEAMMATE NAMES read once at the mount, as the HUD's set-up reads it (D:L77558-77559); absent, the golden's 1
    // LATER 671 (OT.R101; a browser adaptation), SS-2 (H422 answered (a)): the card's 0 / 1 on or off; the look, original
    // or the adaptation's, this browser's Name tags (`./nameTags`), read at the mount too
    const teamNames = o.gameVars?.valve('DISPLAY_MP_TEAM_NAMES') ?? 1;
    hud.setTeammateNames(teamNames !== 0, readNameTags() === 'original');
    hud.setRangeReadout(readRangeReadout() === 'on');   // HUD-ALIVE C (OT.R117, a browser adaptation): this browser's range readout, read at the mount
    // PAR-3 (research 255 s3): `./main`'s `armoryData` line -- the round screens' two bitmaps out of the page's ARMORY read
    // (the lobby's), kept by the HUD across the map's own set.
    // PAR-2: and the seat ARMORY's data, `./main`'s `armoryData` (a seat waiting for it opens it then; no read, none).
    o.armory?.then((d) => { if (!gone) { handRoundScreenBitmaps(hud, d); armoryPart.setData(d && 'layout' in d ? d : null); } }, () => { if (!gone) armoryPart.setData(null); /* no read: the screens' shapes */ });
    startKeys.bind(win as unknown as EventTarget);
    scoreboardKeys.bindKey(win as unknown as EventTarget, o.kbm !== undefined ? kbmNow : null);   // RB-8: Tab, a `kbm` page's while offline
    // N4 (finding 3 of the second read of 1500ee8b05): a presentation alone (`KEPT_PRESENTATION_EVENTS`), which no door takes
    // when kept, never spends the bound a later plant or turret release needs (as `./lobbyMatch`'s load keep); the third
    // read of b179262263 (1): nor a system notice, which the load drops by type -- the loader's own rule (`loadKeeps`).
    hear = o.client.on((ev) => { if (loadKeeps(ev) && pending.length < LOBBY_MATCH_EVENTS_ADAPTATION) pending.push(ev); });
    // TAUNTS (research 301): the Chat menu's taunts -- `/testroom`'s (`./matchTaunts`), the five the session's (`taunts`).
    const taunts = mountTaunts({
      net: () => net, hud, audio: sound.audio, custom: () => o.taunts?.() ?? [], release: () => { throws.grenade.cancelMenuHold(); firearm.held(); },
      otherMenu: () => (o.blocked?.() ?? false) || armory.isOpen() || exchange.isOpen() || throws.inventory.isOpen(), entries: chat.entries,
      nodeAction: () => acts.actions.nodeAction(), takeNodeActionAsk: () => acts.actions.takeNodeActionAsk(),   // lane SJ R3: the radio menu
      talk: o.handOff.talk,   // ONL-16b (W20.R9): the lobby's talk input, one instance across the launch
      runAndTalk: () => startMenu.runAndTalk(),   // MATCH-01: RUN AND TALK as the START menu leaves it
      aborting: () => matchAbort.aborting(),
    });
    // cq41E0VR: the SHOW FPS readout, made with the START menu (IP3: at attach, beside the touch layer's parent).
    fpsReadout = mountFpsReadout(own ? into : doc.body, {
      // VS-4 review F1: the drawn rate -- under a cap the cap's interval where the display is faster, the display's otherwise.
      smoothedMs: () => Math.max(adaptiveRatio.smoothedMs(), drawGate.cap() > 0 ? 1000 / drawGate.cap() : 0), store: pageSettings, zIndex: Number(canvas.style.zIndex || 1000) + 1,
      overlay: () => videoV2.get().overlay, rttMs: () => (net && net.client.rtt > 0 ? net.client.rtt : null),   // VS-4: the overlay's mode, the ping
    });
    // MATCH-01 (research 266 §8): the in-round START menu (`./startMenu`), `/testroom`'s too; its rows' captions the map's HudCLOC.
    const startMenu = new StartMenu({
      options: o.startMenuOptions ?? localStartMenuOptions(),
      seat: () => ({ multiplayer: true, spectator: !!net?.gate().spectator, comeFromLan: !(o.textLine?.online() ?? true) }),
      caption: (id) => menuCaptions?.[String(id)] ?? null,
      title: () => map?.name ?? null,
      sound: (name) => { sound.audio.play(name, null); },
      allowed: () => !!net?.gate().inMatch && !(o.blocked?.() ?? false) && !armory.isOpen() && !exchange.isOpen() && !throws.inventory.isOpen(),
      voiceMask: (on) => { taunts.headset.setVoiceMask(on); },
      // START-PIN (reading, pending review): a wind-up held into START is let go with no throw. The original throws nothing under
      // its menu either: number 3 (`FUN_0059d240`, r4 D4:L495294-495304) takes the input test's off branch (`FUN_0059c140`
      // D4:L494708-494709, 494812-494858), and the wind-up runs only off it (D4:L494094, 494421-494487). DIFFERENT still (research
      // 101 A45; LATER 3341, with the Chat menu's 3310): the original keeps the power and, R1 let go meanwhile, throws at the close; here it goes to 0, no throw.
      opened: () => { taunts.reset(); throws.grenade.cancelMenuHold(); },
      abort: () => { matchAbort.abort(); },
      hud,
      settings: o.settings,
      // cq41E0VR: FULLSCREEN (B199). WM-LAUNCHER (WM.R7, a browser adaptation): SHOW LAUNCHER, the overlay the page
      // offered for this document (`./pageEntry`, `./console/adapters/launch`); none offered, no row.
      adaptations: { fullscreen: matchFullscreen, launcher: () => startMenuLauncher(doc) },
    });
    startMenu.levelStart();                            // R4B-02 review P2: the level load's mask (r4 0x1f6850, D:L55851-55854)
    // SVC-20b-page (research 226 §3): the voice client -- `/testroom`'s (`./voice/voiceClient`), on the taunts' talk flag,
    // at the match audio's HEADSET VOLUME (its tuner source); the microphone at the first talk press only.
    // SVC-22b (research 226 §5): the taunts part's headset UX -- the notice, the no-headset line, the round's modulation.
    // VOICE-LATE-3 (research 226 §3.3): `reportTo`, the server a development build's posted voice counters go to (a playtest
    // instrument; nothing is posted in a release build or without `?devmode`)
    // VOICE-MATCH-RED (LATER 60): the voice's link is the lobby's client until the `NetPage` is set, as `side` reads it --
    // that constructor replays the events kept on the loading screen, and since LOAD-HOLD (b151af927) they hold round 1's
    // `voiceFloor` (server `room.ts` `voiceRoundStart`); with no link then, the voice's `sync` took the set `net` for a
    // new client at its next `pad` and dropped that floor entry, the round's channel null until the next one.
    const voice = mountVoice({ net: () => net ?? { client: o.client }, tuners: () => sound.audio.getTuners(), headset: taunts.headset, reportTo: () => voiceReportSocket(o.handOff),
      // STREAMER-P1 (IQ-229 F1): Voice from others' friends & clan in a round, by the match's own seat names.
      friendOrClan: friendOrClanBySeat((id) => net?.nameOf(id) ?? null),
    });
    // `./main`'s overlay: WEAPON EXCHANGE, the R2 inventory and TAUNTS on the HUD's layer (no tactical map here).
    // The tactical map, under the rest (`./main`'s order), for a `kbm` page only.
    if (o.kbm !== undefined) tacMap = new TacMap(() => walk.mode() === 'walk' && !armory.isOpen() && !(o.blocked?.() ?? false));
    hud.setOverlay(borrowHudSizes((frame, sizes) => {
      const feet = walk.feet();
      const tac = tacMap?.layout(frame, map?.tac ?? null, feet ? [feet[0], feet[2]] : [0, 0], fly.pose().yaw, sizes) ?? null;
      const ws = exchange.overlay(frame, sizes), inv = throws.inventory.draw(frame, sizes), chat = taunts.draw(frame, sizes), menu = startMenu.draw(frame, sizes);   // MATCH-01: the START menu last, over them
      if (!ws.quads.length && !inv.quads.length && !chat.quads.length && !menu.quads.length) return tac;
      return { quads: [...(tac?.quads ?? []), ...ws.quads, ...inv.quads, ...chat.quads, ...menu.quads], tris: [...(tac?.tris ?? []), ...ws.tris] };
    }));
    firearm.fire.bindKey(gated as unknown as EventTarget, o.kbm !== undefined ? kbmNow : null);   // R; RB-8: a `kbm` page's while offline
    if (import.meta.env.DEV || o.kbm !== undefined) {                 // OT.R38: the mouse a development build's only; RB-8: or a `kbm` page's
      if (import.meta.env.DEV) mouseSite('s2u-mouse-zoom');
      canvas.addEventListener('mousedown', onMouseDown);
    }
    if (o.kbm !== undefined) bindTestroomKeys();                       // the test room's keys (OT.R114), offline only
    pads.attach({ addEventListener: (type: string, fn: EventListener) => { padsOn.push([type, fn]); win.addEventListener(type, fn); } } as unknown as EventTarget);
    /**
     * PAR-5 (`./matchTouch`, research 222 §11): `/testroom`'s touch layer, built on the match's root over its canvas -- a real
     * touch device's controls (OT.R29: START lets one in without a controller; a browser adaptation) -- with WEAPON EXCHANGE's
     * INV and its taps on the open menu, a touch's alone (no mouse in a release, OT.R38); and the phone's tip.
     */
    const touch = mountTouch(own ? into : doc.body, {
      stance: pressUnlessArmory<'up' | 'cancel'>(() => armory.isOpen(), (event) => walk.stanceTouch(event)),
      fire: (down) => firearm.trigger(down),
      reload: unlessArmory(() => armory.isOpen(), () => { if (walk.mode() === 'walk' && !walk.isDead()) firearm.fire.reload(); }),
      cancelAction: () => { acts.cancel('touch'); },
      exchange, covered: () => armory.isOpen() || (o.blocked?.() ?? false), win, build: { zIndex: Number(canvas.style.zIndex || 0) + 1 },
    });
    const keepClear = keepClearWatch(own ? into : doc.body, canvas);   // OT.R82: the touch controls' boxes, at a change (`./hudMessagePanel`)
    const touchTaps = new AbortController();
    exchangeTaps(canvas, exchange, { touchOnly: true, signal: touchTaps.signal });
    // WM-DATA (a browser adaptation, `./hudPointer`): the pointer over the canvas to the HUD, the scoreboard's hovered
    // ping; moves, leaves and cancels only -- no input the game reads; gone with the match (the taps' signal).
    bindHudPointer(canvas, hud, touchTaps.signal);
    if (hudEditor) bindHudHistory(canvas, hud, gamePad.input, {
      external: () => externalWhispers(o.externalWhispers?.()), connected: () => (net?.client ?? o.client).state === 'open',   // LATER 2923: as the editor's
    }, touchTaps.signal);
    const offTip = mountTip({ local: tipStoreOf(pageSettings), session: tipStoreOf(tabSettings), pads: () => pads.count(), show: (text, dismiss) => { touch.showTip(text, dismiss); } });   // the page's settings path (R99.3), as `./main`'s
    /** OPTIONS (research 302 §4; `UIStoreOptions`, 04 O11): the session's stored options, each frame -- the part both pages mount. */
    const playOptions = matchOptions(o.options);
    const lanes: LaneParts = {
      walk, firearm, stanceButton,
      shoulder: (which) => { throws.takeSlot(throws.inventory.binds()[which]); },   // the slot each holds (the R2 inventory's binds)
      action: (before, after, dt) => { acts.lanes(before, after, dt); },   // ACT-3: `./main`'s (main.ts:942) -- XR-06's lifecycle, then research 86's lanes
      useOffered: () => acts.pick() !== null,   // COD Modern's reload/use: the use alone while one is offered
      fireModeSetting: playOptions.fireModeSetting,      // PAR-22: the stored OPTIONS' (research 254 s3; `./matchOptions`)
    };
    normalInput?.bind({
      // Only the agent's own held lanes are cancelled between frames; the merged input drops the rest next frame.
      // LATER 436/447: the trigger and a stance hold the agent let go are released (no tap at the stance's release), unless a
      // human holds that lane too.
      release: ({ action, fire, stance }) => {
        if (action) acts.cancel('blur');
        if (fire && !humanHeld.fire) firearm.held();
        if (stance && !humanHeld.stance) stanceButton.forgetPress();   // the review's F1: the human's Crouch and Prone binds kept
      },
      equip: (item) => !gone && !armory.isOpen() && !startMenu.isOpen() && !taunts.isOpen() && !exchange.isOpen()
        && throws.takeSlot(item === 'rifle' ? 0 : item === 'pistol' ? 1 : item + 1),
      armoryKey: (code) => !gone && !(o.blocked?.() ?? false) && armory.isOpen() && armory.key(code),
    });
    // The browser spec's hook (`MATCH_WINDOW_HOOK`), a development build's only.
    const heard: Record<string, number> = {};
    const count = (ev: ServerEvent): void => {
      heard[ev.type] = (heard[ev.type] ?? 0) + 1;
      // LATER 1327 (b): the phases' causes, heard as the page hears them (a shot, a detonation, a round's start).
      const at = globalThis.performance?.now() ?? 0;
      if (ev.type === 'shot') perfPhases.shot(at);
      else if (ev.type === 'detonate') perfPhases.detonate(at);
      else if (ev.type === 'roundStart') perfPhases.roundStart(at);
    };
    offHeard = o.client.on(count);
    if (import.meta.env.DEV) {
      (win as unknown as { __crane?: () => ReturnType<typeof craneScene> }).__crane = () => craneScene(view?.group ?? null, cranes.hookState());
      (win as unknown as Record<string, unknown>)[MATCH_WINDOW_HOOK] = {
        ...devHook,                                      // CPS: renderStats, shadowStats, seatState, gpuStats (under `devStats`)
        team: () => net?.client.team ?? o.client.team ?? null,
        respawnTerms: () => net?.respawnTerms() ?? null,   // B138's instrument (dev only: the hook is folded out of builds)
        side,
        kit: () => [...loadouts.loadout()],
        body: () => {
          const b = ownBody.loaded();
          const of = (s: Side): boolean => !!b && (map?.types?.[s].includes(b) || b === (s === 'seal' ? map?.body : map?.terrorist));
          return { side: of('terrorist') ? 'terrorist' : of('seal') ? 'seal' : null, model: b?.model ?? null };
        },
        kits: () => ({
          seal: (map?.arsenal?.map?.kits.seal ?? []).map((k) => [...k.loadout]),
          terrorist: (map?.arsenal?.map?.kits.terrorist ?? []).map((k) => [...k.loadout]),
        }),
        other: (id) => ({ team: remote.teamOf(id), body: remote.bodySide(id) }),
        id: () => (net?.client ?? o.client).id,
        others: () => { const c = net?.client ?? o.client; return c.bodies().filter((b) => b.id !== c.id).map((b) => b.id); },
        appearances: () => remote.appearances(),
        heard: () => ({ ...heard }),
        audio: () => sound.audio.stats(),
        hud: () => hud.state(),                          // ACT-1: the HUD's model (the bomb's marks); ACT-4's reads after `aimAt`
        drawing: () => renderer !== null,                // PAR-48c: a test instrument, no game behaviour -- whether the match's renderer has come
        taunts: () => taunts.state(),
        weaponSelect: () => exchange.state(),            // PAR-1: `./main`'s `weaponSelect()` less the touch button (PAR-5's)
        armory: () => armoryPart.state(),                // PAR-2: `./main`'s `armory()` (`./matchArmory` `state`)
        openArmory: () => armoryPart.open(),             // PAR-2: `./main`'s -- opens it as a seat's join does (a playtest instrument)
        chat: () => chat.state(),
        voice: () => voice.state(),
        startMenu: () => ({ ...startMenu.state(), labels: startMenu.labels() }),   // MATCH-01 / MATCH-02: the START menu, read only
        settings: () => o.settings?.state() ?? null,
        settingsFrame: () => o.settings?.readFrame() ?? null,    // GM-09: the overlay's frame (a test aid, read only)
        options: () => ({ ...playOptions.current(), pitchInverted: fly.lookOptions().invertPitch, bob: fly.originalHeadBob }),
        ownBody: () => ownBodyRead(play, throws.throwPose),   // PB.R2's goldens: `./main`'s, the own body as drawn (read-only)
        aimAt: (id, aimHeight) => {
          const c = net?.client ?? o.client;
          const body = c.bodies().find((b) => b.id === id), eye = walk.fireAim()?.eye;
          if (!body || !eye) return false;
          const [dx, dy, dz] = [body.feet[0] - eye[0], body.feet[1] + aimHeight - eye[1], body.feet[2] - eye[2]];
          fly.setPose({ yaw: (Math.atan2(-dx, -dz) * 180) / Math.PI, pitch: (Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI });
          return true;
        },
        // ACT-4 (ruling ACT.R4, research 250 s5): what the menu-path specs read (`e2e/menuMatch.ts` `ACT4_READS`), each
        // `./main`'s `__viewer` line; no `teleport` on a served match. The match is played on foot with no fly toggle, so
        // `setCamera` keeps the walk (`./main`'s `playOn && !FLY.toggle`).
        feet: () => walk.feet(),                         // `./main`'s `feet`
        setCamera: (pose) => walk.setCamera(pose, true),   // `./main`'s `setCamera`
        pose: () => fly.pose(),                          // `./main`'s `pose`
        floorUnder: (x, z, y, from = y) => {             // `./main`'s `floorUnder`: the walk's floor pick (FUN_005b5d40)
          const grid = walk.grid();
          return grid ? (selectFloor(probeGround(grid, x, z), from + probeLiftOf('stand'), y)?.y ?? null) : null;
        },
        doors: () => doors.stats(),                      // `./main`'s `doors`
        traversal: () => traversal.stats(),              // `./main`'s `traversal`
        worldStates: () => world?.world.states().map(({ path, active }) => ({ path, active })) ?? null,   // `./main`'s, on the page's world
        worldActive: (path) => world?.world.isActive(path) ?? null,   // `./main`'s `worldActive`
        basePulse: () => world?.world.basePulse() ?? null,   // `./main`'s `basePulse` (PB-9b), on the page's world
        // LATER 568's probe (a browser adaptation, read only): the gate as last framed, each body as drawn by it.
        zoneGate: () => {
          const grid = walk.grid();
          const regionAt = (f: readonly number[] | null): number | null => {
            if (!grid || !f) return null;
            const h = probeFloor(grid, f[0]!, f[1]!, f[2]!);
            return h ? h.poly.region >>> 0 : NO_REGION;
          };
          const viewed = walk.feet(), eye = walk.lookAim()?.eye ?? null;
          return {
            framed: net !== null && grid !== null,
            floor: regionCull.floor >>> 0, eyeRegion: regionCull.eyeRegion >>> 0, mask: regionCull.mask >>> 0,
            viewed, viewedRegion: regionAt(viewed),
            eye: eye ? [eye[0]!, eye[1]!, eye[2]!] : null, eyeUnder: grid && eye ? regionUnder(grid, eye) : null,
            spectator: net?.client.role === 'spectator',
            bodies: remote.seenForDev().bodies.map((b) => {
              let meshes = 0, onLayer0 = 0;
              b.group.traverse((o) => { if ((o as { isMesh?: boolean }).isMesh) { meshes++; if (o.layers.isEnabled(0)) onLayer0++; } });
              const feet = remote.feet(b.id);
              return {
                id: b.id, bot: net?.isBot(b.id) ?? false, alive: b.alive, visible: b.group.visible, meshes, onLayer0,
                zone: regionCull.zone(b.id), drawn: regionCull.drawn(b.id), feet, region: regionAt(feet),
              };
            }),
          };
        },
        gates: () => gates.stats(),                      // FP.R13: `./main`'s `gates` (a test instrument)
        escortees: () => [...(net?.hostages().values() ?? [])].map((h) => ({   // FP.R13: the room's hostages as told
          id: h.id, name: 'name' in h ? h.name : null, at: remote.feet(h.id) ?? ('at' in h ? [...h.at] : null), alive: h.alive, ai: h.ai, leader: h.leader, rescued: h.ai === 0x11,
        })),
        alive: () => (net ? net.gate().alive : true),    // `./main`'s `weaponSelect().gate.alive` (its `exchangeGate`: no match, alive)
        waiting: () => net?.waitingRoom() ?? true,       // `./main`'s `net().waiting`; no NetPage yet, still waiting
        // ACT-2 (research 250 s3): `./main`'s W0-gate reads (`./turretHook`) -- the placements and the held one, the drawn parts.
        turrets: () => ({ placements: (map?.turrets ?? []).map(placementView), ...acts.turrets.stats() }),
        turretParts: () => drawnTurretParts(view?.group ?? null, (map?.turrets ?? []).map((t) => t.root)),
      } satisfies MatchWindowHook;
    }
    // KEYBOARD-WHISPER (OT.R48; research 266 §3.9): the online round's USB-keyboard text line on the HUD, its `/w` whisper
    // through the lobby's path; the round's actors the score's rows (`ROUND_ACTOR_NAMES_READING`), the sender the seat.
    const line = o.textLine;
    const typed = line ? mountRoundTextLine({
      hud, win, online: () => !gone && line.online(), whisper: (message, name) => { line.whisper(message, name); },
      actors: () => net?.rows ?? [],
      sender: () => (net ? { id: net.client.id, spectator: net.client.role !== 'player' } : null),
      menu: menuHolds,   // ROUND-LINE-YIELDS (#260): a closed DEV line leaves its keys to an open menu; ENTER opens the line (ROUND_CHAT_ENTER_OPENS_ADAPTATION), so the START menu and TAUNTS, which take ENTER, are in the list too
      sendChat: (text, team) => { if (net?.client.state === 'open') net.client.send({ type: 'chat', text, ...(team ? { team: true } : {}) }); },   // RC-2 (V21.R15a): ROUND_CHAT_SEND_ADAPTATION
    }) : null;
    if (typed) gamePad.input.roundLine = typed.line;   // BIND-COLUMN R1 (OT.R169): no bound key feeds a lane while the player types in it
    adopt({ normalInput, taunts, startMenu, voice, touch, keepClear, touchTaps, offTip, playOptions, lanes, typed });
    attached = true;                                   // the hand-off's parts in: the frame and `padFrame` reach them from here
    applyTierAndFilter(videoV2.get());                 // VS-5 review F3: the page's one map at this mount's tier (another's teardown resets it)
    if (map) setMapInPlay(mapBrightnessKey(map.archive, o.handOff?.welcome?.variant));   // LATER 1666 (the review's F1): a map placed at the prepare comes into play with the attach
    beaconMatchBegan();                                // CLIENT_ERROR_BEACON_ADAPTATION: a report's matchElapsedMs counts from here
    setInputPhase('match'); matchDiag.begin(globalThis.performance?.now() ?? 0, diagSource);   // XBOX-DIAG: from the same instant
    offRounds = firearm.fire.subscribe((e) => { if (e.type === 'round') matchDiag.round(); });   // I-4 (an instrument, read-only): a round the fire lane fired
    padHint.begin(globalThis.performance?.now() ?? 0, matchDiag.xboxConsole);   // XBOX-PAD-HINT: its 10 s from the same mount
    // NO-BACKEND-NOTICE (#790): no renderer by the bound after the attach (or a rejected one): the notice, its Leave match by
    // the START menu's ABORT path (the player's press, never automatic), one contextdiag row `no-backend`.
    // LATER 896 (`./graphicsLost`, `./seatKeep`): a lost context's notice carries "Reload and rejoin" (the seat kept through
    // that reload: no bye, no logout) and "Leave match" (the same ABORT path); nothing promised about the body.
    lostLeave = setGraphicsLostAction({ lines: GRAPHICS_LOST_REJOIN_LINES, actions: [
      { label: GRAPHICS_LOST_REJOIN_LABEL, run: () => { keepSeatOnUnload(); doc.defaultView?.location.reload(); } },
      { label: GRAPHICS_LOST_LEAVE_LABEL, run: () => { matchAbort.abort(); } },
    ] });
    noBackend = watchMatchBackend(made, { doc, leave: () => { matchAbort.abort(); }, report: (why, reason) => { matchDiag.lost(why, globalThis.performance?.now() ?? 0, noBackendExtra(reason, creationError.last())); } });
    if (placed) { gameLines(placed.map); soundLines(placed); }   // `place`'s hand-off lines, when the world came first
    reseat();                                          // the hand-off's client's side, should the lobby's last read differ

    /** The match on the lobby's client, once the world is in (its walk then stands the room's last spawn: `rebind`). */
    const join = (): void => {
      hear?.(); hear = null;
      const welcome = o.events.find((e): e is Extract<ServerEvent, { type: 'welcome' }> => e.type === 'welcome') ?? null;
      // DGR A2 (OT.R137), the review's F4: a line drawn with no hand-off welcome is drawn again from the room's own.
      if (map && !o.gameMode && welcome && welcome.gameType !== o.handOff?.welcome?.gameType) hud.setGame(variantGameName(map.name, map.archive, welcome.variant), roomModeName(mapRankOf(map)?.mode ?? '', welcome.gameType));
      const adopted = [...o.events, ...pending];         // the room's events so far: the lobby's, then those heard since the mount
      const rules: Rules = welcome?.rules ?? resolveRules('', null).rules;
      // The deps both pages share (`./matchNet`), on the front end's switch, the throwables' (`./matchThrow`, MATCH-THROW),
      // the sound's (`./matchSound`, MATCH-SOUND), the seat ARMORY's (`./matchArmory`, PAR-2), and its own: the game on the
      // lobby's client.
      const deps = matchNetDeps({
        caps: FRONT_END_CAPABILITIES, walk, remote, hud, fly, loadouts, firearm,
        clips: () => clips, map: () => map, side, followTeam,
        menuOpen: () => (o.blocked?.() ?? false) || exchange.isOpen() || taunts.isOpen() || armory.isOpen() || startMenu.isOpen(),   // the hold, WEAPON EXCHANGE, TAUNTS, the ARMORY, the START menu
        povNet: () => net?.client ?? null,               // PV-6b: the player's view's rig reads the page's client
        // A round's start (and an abandon) empties both decal pools and the air (CMPExitState L76084) and the wash: on
        // /testroom the ARMORY's glue does it; here the parts' own (the MATCH-THROW review's finding 1), ahead of the ARMORY's.
        // ACT-5: and nothing offered from the round before (`hostages.reset()`): a port-side cache clear with no source in the
        // original, changing nothing a player sees (`HostagePage.frame` stales the offer each frame; research 250 s6).
        // PAR-4: and the world drops with the air (`./main`'s `clearAir`: DROP_LIFETIME_PLACEHOLDER).
        // LATER 1542 (reading, pending review): the round's reset closes WEAPON EXCHANGE over the kit (S8, research 94 B4's
        // round reset) and then the START menu -- the HUD's reset `FUN_001fb790` (D:L57684, D:L57716-57717), online, run by
        // `FUN_002a7d40` (D:L149755-149757; r0004's twin 0x2a94f0, 0x2a98b4 then 0x2a98c0) BEFORE the round start `FUN_001fb420` (D:L149758: `startMenu.roundStart()`'s
        // cursor and lockout, D:L57616) -- and never at a spawn (MATCH-01's close was `respawned`'s until LATER 1542).
        // LATER 1525: the same reset's Chat-menu close (`FUN_00235300(menu, 0)` D:L57725, after the START menu's) ends a
        // route-A talk as r0004's close does (`./matchTaunts` `reset`, its 0.3 s hold); every console's round reset (no seat
        // test; here also an abandon), not at a seat's own respawn (none of the close's 14 sites is on a spawn path).
        roundClear: () => { firearm.fire.clearMarks(); firearm.effects.clearFootprints(); traversal.clearRipples(); remote.clearWakes(); throws.roundStart(); hostages.reset(); drops.reset(); exchange.reset(); startMenu.reset(); taunts.reset(); startMenu.roundStart(); regionCull.reset(); },   // LATER 415 F2
      }, {
        ...exchange.netHooks(),                          // PAR-1: `./main`'s `answered` -- the menu shows the kit the room will spawn
        // `./main`'s: the pouch too at a spawn (the page's spent rings do not outlive it). No menu closes here: an open WEAPON
        // EXCHANGE or START menu stays open over a respawn (LATER 1542: the spawn path, FUN_00547350 / FUN_00598b90, closes
        // neither; the round's reset above does).
        respawned: () => { spawned = true; throws.grenade.refill(); throws.inventory.firstSpawn(readQuickSlots(pageQuickStore, armoryPart.world())); },   // PAR-94 B2: the seat spawned; QSP.R3: the first spawn takes the stored quick slots
        died: () => { acts.cancel('death'); },           // ACT-3: `./main`'s XR-06 (main.ts:1721) -- a death cancels the action button's hold
      }, {
        ownCorpseExpired: () => play.ownCorpseExpired(), // RSP-6: `./main`'s same rendered-body expiry, no separate timer
        loadingHeld: () => o.blocked?.() ?? false,       // ESCORT-TIMER-BAR fold 2: `./main`'s -- the hold alone of `menuOpen`, no timer-bar pause
        joinLeaveLines: readJoinLeaveLine() === 'on',    // PRS-888 (a browser adaptation): this browser's Join/leave lines, read at the mount
        roundScore: readRoundScore() === 'on',   // HUD-ROUND-SCORE (OT.R237 (3), a browser adaptation): this browser's Round score, read at the mount
        respawnInputBlocked: () => throws.inventory.isOpen(), // RSP-8: same existing R2 owner, scoped to the new press gate
        ...throws.netDeps(),
        ...sound.netDeps(),
        hostageState: (ev) => hostages.state(ev),       // ACT-5: `./main`'s HX-4a line (`PART_DEPS.hostages`, research 239 s7)
        // PAR-4: the world drops' (`PART_DEPS.worldDrops`, `./main`'s PF-34 lines): the room's drops, a welcome's set too;
        // the live kit after a pickup, no fill (the one firearm's `takeKit`).
        drops,
        kitChanged: (l, s, r, f, k, a) => { firearm.takeKit(l, s, r, f, k, a); },
        ...taunts.netDeps(),
        ...chat.netDeps(),
        ...voice.netDeps(),                              // SVC-20b-page: the floor entry and the room's voice frames
        ...armoryPart.netDeps(),                         // PAR-2: the hello's `armory`, a seat it opens on, the two round ends
        ...(o.gameChat ? { gameChat: o.gameChat } : {}),  // SVC-19: the room's game-session line, to the lobby's panel (research 266 §3.4)
        // RC-3 ROUND-CHAT (V21.R15a, a browser adaptation): a round line (`chat` with `round`) on the HUD; OFF hides it
        roundChat: roundChatPost({ hud, external: () => externalWhispers(o.externalWhispers?.()), censor: censorIfOn, self: () => net?.client.id ?? null }),   // PSR-6: the profanity filter
        ...(o.systemMessage ? { systemMessage: o.systemMessage } : {}),   // SA-43c Part 2: the room's system message, to the front end's routing
        game: {
          id: o.handOff.mediusWorldId, ...gameSeatOf(o.handOff), holds: (h) => { o.holds(h); },   // SA-6b: the pinned URL and ticket, or a placed game's door and token
          ...(o.handOff.reseat ? { reseat: o.handOff.reseat } : {}),   // SA-6c (GAME_RETOKEN_ADAPTATION): the lobby's one provider, every retry re-tokened
          ended: (dialog) => { endedDialog ??= dialog; },
          adopt: { client: o.client, events: adopted, deferred: true },   // Codex C85b (ii): replayed below, after the follow
        },
      });
      pending.length = 0;
      const path = missionMapPath(o.handOff.mission) ?? '';
      // Protocol 10 (MAP-03): the page's world follows the room's -- handed to the adopted lobby client by `NetPage`
      // (`NetClient.setWorld`), as /testroom's own client takes its `world` dep; none before a map is in.
      // LATER 359a F3: the fast retries put off at random, up to RESUME_RETRY_JITTER_MS_ADAPTATION (a room's pages spread).
      net = new NetPage({ ...deps, world: () => world?.world ?? null, retryJitterMs: () => Math.random() * RESUME_RETRY_JITTER_MS_ADAPTATION }, o.handOff.pinned.url, stemOf(path), welcome?.name ?? '', undefined, false, rules);
      acts.follow(net.client);                           // ACT-1: `./main`'s wave 4 -- the bomb, the turrets and the switches follow this room
      net.onClient((c) => { offHeard(); offHeard = c.on(count); });   // LATER 2923: the count and the phases' causes hear a reconnect's client
      // The adoption's own line (research 250 s2): `/testroom`'s client is new, its welcome still to come; this one was
      // welcomed in the lobby, so the part is told what the NetPage was told -- the welcome's `objective` (the bomb on the
      // ground, or carried) and occupied turrets, and every event since -- or a joiner draws no bomb until it next changes.
      // Codex C85b (ii): each kept event right after the page's own handling of it, in the room's order, after the reset.
      net.replayAdopted((ev) => acts.roomEvents.emit(ev));
    };
    joinNow = join;
    if (worldIn) join();
    // A prepared match's frames, stopped at its gate, go on: its clock from here (the pause no frame's real time).
    if (!gone && frameId === 0) { frameTime.restart(); frameId = win.requestAnimationFrame(frame); }
    return {
      canvas,
      net: () => net,
      ended: () => matchAbort.ended() ?? endedDialog ?? (net ? null : finalCloseDialog(o.client)),
      lobbyLine: (line) => { if (!gone) roundChat.line(line); },
      release: () => {
        if (gone) return null;
        const client = net ? net.release() : o.client.state === 'open' ? o.client : (o.client.close(), null);
        teardown();
        return client;
      },
      close: () => {
        if (gone) return;
        if (net) net.close(); else o.client.close();
        teardown();
      },
    };
  };
  return {
    canvas,
    reseat,
    attach: (into, a) => {
      if (gone || attached) throw new Error('a prepared match is attached once, and not once let go');
      // The review's finding 1: only the hand-off's own options come in -- a stage-1 key a caller hands on with them (the
      // loader's mount passes the hand-off's whole options, its `audio` among them) never replaces the stage's: the match
      // was built on the stage's audio, picture and window, and its teardown lets those go, once.
      const handOff: Record<string, unknown> = { ...a };
      for (const key of MATCH_STAGE_KEYS) delete handOff[key];
      return attachTo(into, Object.assign(o, { blocked: undefined }, handOff) as MatchMountOptions);
    },
    drop: () => { if (!attached && !gone) teardown(); },
  };
}

/** A worker the loader asks (`./worker`'s; the tests' fake). */
export interface MatchWorker {
  postMessage(request: ViewerRequest): void;
  addEventListener(type: 'message', fn: (e: MessageEvent<ViewerResponse>) => void): void;
  addEventListener(type: 'error', fn: () => void): void;
  terminate(): void;
}

/** The front end's match loader: the mission's world decoded while the loading screen shows, then the match mounted on it. */
export interface MatchLoader {
  /**
   * The mission's world and clips (the last mission's kept); null on failure. A new public call retries a failed load.
   * DAY-8: `variant`, the welcome's (`welcome.variant`), is applied to the worker's map (`matchVariant`); the kept load is
   * the mission AND the variant.
   */
  load(mission: string, variant?: MatchVariant): Promise<MatchAssets | null>;
  /**
   * IP3 (`LOAD_REPORT_AT_PREPARED_READING`): the mission's match made ready to draw before the load is reported -- the
   * mount's own stage 1 (`prepareMount`) on the assets (`load`), its canvas hidden: the construction, `place`, the
   * renderer, the picture and the three warms, its frames drawn until its BLACK-GAP gate holds. Settles then; never
   * rejects (a failure settles too, nothing kept, logged once). One prepared match is kept: `mount` of its mission
   * attaches it (no second renderer, world or warm); a `load` or `prepare` of another mission, `dropPrepared`, `dispose`
   * and a lost context on its canvas let it go (its own teardown).
   */
  prepare(mission: string, variant?: MatchVariant): Promise<void>;
  /**
   * IP3's lobby prepare (`./lobbyPrepare` `LOBBY_PREPARE_ADAPTATION`): whether `mission`'s match is prepared, being
   * prepared, or neither (null) -- what the hand-off's prepare finds (`./loadMarks` `markLobbyPrepared`).
   */
  holds(mission: string, variant?: MatchVariant): 'prepared' | 'preparing' | null;
  /**
   * IP3's lobby prepare: the prepared match let go -- or the one being prepared, at once -- by its own teardown (the
   * renderer, the canvas, the world, the effects, the audio); the loader, its worker and its decoded mission kept
   * (`dispose` lets all go).
   */
  dropPrepared(): void;
  /** IP3 (5d's ruling (a)): the side source changed (`MatchLoaderOptions.side`): the prepared match re-seats (`PreparedMount.reseat`). */
  reseat(): void;
  mount(target: HTMLElement, o: Omit<MatchMountOptions, 'assets'>): MountedMatch;
  dispose(): void;
}

export interface MatchLoaderOptions {
  /** Browser adaptation: a replacement mission cancels obsolete decode work; default on the Xbox class/preset. */
  cancelSupersededLoads?: boolean;
  /** Browser adaptation: release each decoder before starting the next request; default on the Xbox class/preset. */
  serialWorkerRequests?: boolean;
  /**
   * Browser adaptation (no original; product track, PR #631's Xbox memory work), scoped to the Xbox preset by default
   * (`./graphicsBackend`): the worker is terminated once a load's assets are in and nothing is asked of it, so the
   * archive, its decode garbage, the sound banks and the loops' samples it holds go with it. The assets themselves are
   * the page's (transferred, kept in `kept`); a later request makes a fresh worker. Nothing the game does changes.
   */
  releaseWorkerAfterLoad?: boolean;
  /** IP3: the renderer `prepare` makes over its canvas; absent, `./renderer`'s (the mount's default). The tests' fakes. */
  renderer?: (canvas: HTMLCanvasElement, choice?: RendererRetryChoice) => Promise<MatchRenderer>;
  /** IP3: the document `prepare` makes its canvas in (on its body); absent, the page's. */
  doc?: Document;
  /**
   * IP3 (the review's F3): the page asks for the HD pack collected before the world (until B206 ML-6, the HD picture). The
   * mount's `applyPicture` collects the pack's textures (`hdTextures.collect()`) before its `place` builds the world, and
   * a world the prepare built came before any collect -- so under it `prepare` does nothing and `mount` takes no prepared
   * match (it builds its own, as before IP3). Absent, never -- the front end gives none since ML-6 (a pack chosen in
   * MODS is registered from the map's decodes after the world, ML-3).
   */
  hdPack?: () => boolean;
  /**
   * IP3: the stage-1 inputs a prepare has before any hand-off, each the one the hand-off's mount is given -- VIDEO MODE's
   * picture (`./picture`'s keeper, followed by the mount's own `observe`), the window, and the match's audio (made for
   * the prepare; the hand-off's own audio is then let go unused). A mount whose window or picture is another's, or that
   * names one of the forge's stage-1 options, takes no prepared match.
   */
  picture?: MatchMountOptions['picture'];
  /** VIDEO-SHAPE (`./shape`): the page's shape keeper, as the picture's -- the one the hand-off's mount is given. */
  shape?: MatchMountOptions['shape'];
  win?: MatchWindow;
  audio?: () => MatchAudio | undefined;
  /** IP3: the seat's side before the hand-off (`MatchStageOne.side`: the game lobby's own client's team); absent, the SEAL's. */
  side?: () => Team | null;
}

/** DAY-8: the map variant a welcome tells (`./net/protocol` welcome `variant`, DAY-7a); absent, the map as decoded. */
export type MatchVariant = import('@s2u/archive').MapVariant;

/**
 * DAY-8 (product track; a browser adaptation, DAY.R1 -- never the original's picture): the told variant applied to the
 * worker's map, once, before the match's assets -- `./variants/withVariant` over `./variants/profiles`
 * `loadVariantProfile` (both imported only when a variant is told). With no profile (the switch off, DAY.R9; the public
 * export without the data; a pair not built), or a diagnostic from `withVariant`, the map as decoded, with one
 * diagnostic line logged and kept on it (`LoadedMap.diagnostics`; DAY-4's review F2: `withVariant` says nothing for a
 * missing profile). The worker's map is never mutated.
 */
async function matchVariant(map: LoadedMap, variant: MatchVariant): Promise<LoadedMap> {
  const label = `${map.archive} ${variant}`;
  let line: string;
  try {
    const [{ loadVariantProfile }, { withVariant }] = await Promise.all([import('./variants/profiles'), import('./variants/withVariant')]);
    const profile = await loadVariantProfile(map.archive, variant);
    if (profile) {
      const told = withVariant(map, profile);
      if (told.diagnostic === undefined) return told.map;
      line = told.diagnostic;
    } else {
      line = `variant ${label}: no profile (not built for this map, or the variant data switch off); drawn as decoded`;
    }
  } catch (e) {
    line = `variant ${label}: the profile would not apply (${e instanceof Error ? e.message : String(e)}); drawn as decoded`;
  }
  console.warn(`match load: ${line}`);
  return { ...map, diagnostics: [...(map.diagnostics ?? []), line] };
}

/**
 * The map viewer's worker (`./worker`: the archive read off the visitor's disc image or the served tree, decoded off
 * the page's thread, as `/testroom` reads it) asked for the mission's map and the play clips. One mission is kept: the
 * load the loading screen started is the one the match mounts on.
 */
export function matchLoader(source: SourceRequest, makeWorker: () => MatchWorker = () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as MatchWorker, options: MatchLoaderOptions = {}): MatchLoader {
  const releaseWorkerAfterLoad = options.releaseWorkerAfterLoad ?? (readGraphicsBackend() === 'xbox' || pageDeviceClass() === 'xbox');   // VS-7 review F3: the Xbox class too
  const serialWorkerRequests = options.serialWorkerRequests ?? (readGraphicsBackend() === 'xbox' || pageDeviceClass() === 'xbox');
  const cancelSupersededLoads = options.cancelSupersededLoads ?? (readGraphicsBackend() === 'xbox' || pageDeviceClass() === 'xbox');
  try { pageMatchDiag(); } catch { /* an instrument never stops the load (review L2) */ }   // XBOX-790-LOADDIAG: the page's diagnostic made with the loader -- a loss during its first load reports, its stages followed from load-start
  let disposed = false;
  let generation = 0;
  let worker: MatchWorker | null = null;
  let ids = 0;
  const waiting = new Map<number, (r: ViewerResponse | null) => void>();
  const sounds = new Map<number, SoundData>();
  const stopWorker = (): void => {
    const old = worker;
    worker = null;                                      // reject late replies before terminating the isolate
    old?.terminate();
    const pending = [...waiting.values()];
    waiting.clear(); sounds.clear();
    for (const done of pending) done(null);
  };
  const ask = (request: ViewerRequest): Promise<ViewerResponse | null> => new Promise((res) => {
    if (disposed) { res(null); return; }
    waiting.set(request.id, res);
    noteXboxMemory(`worker-queued:${request.kind}`, { requestId: request.id });
    try {
      if (!worker) {
        const own = serialWorkerRequests ? serialMatchWorker(makeWorker) : makeWorker();
        worker = own;
        own.addEventListener('message', (e: MessageEvent<ViewerResponse>) => {
          if (disposed || worker !== own || !waiting.has(e.data.id)) return;
          const m = e.data;
          noteXboxWorkerReply(m);
          if (m.kind === 'progress' || m.kind === 'loading') return;
          noteLoadReply(m);                             // XBOX-790-LOADDIAG: the reply as a stage, its bytes
          // Sound's first answer is retained only while its request is live; its loops settle the request.
          if (m.kind === 'sound') { sounds.set(m.id, m.data); return; }
          const done = waiting.get(m.id)!;
          waiting.delete(m.id); done(m.kind === 'error' ? null : m);
        });
        own.addEventListener('error', () => {
          if (disposed || worker !== own) return;
          noteXboxMemory('worker-crash', {}, true); noteLoadStage('crash'); stopWorker();         // XBOX-790-LOADDIAG: the worker lost
        });
      }
      worker.postMessage(request);
    } catch {
      noteXboxMemory('worker-crash', {}, true); noteLoadStage('crash'); stopWorker();           // XBOX-790-LOADDIAG: the worker lost
    }
  });
  /** `./main`'s `askSound`: the map's sound data and its loops, of the same source, its path and archive (MATCH-SOUND). */
  // XMAS-FIRE-AUDIO: `borrowed`, the map reply's borrowed sounds (Frostroads' ambients from other maps), lent and sounded as
  // the Forge's Play lends them (`./forge/match` `lent.sounds`, `lent.emitters`); a stock map's reply carries none.
  const askSound = ({ path, archive, snowFootsteps }: LoadedMap, borrowed?: Extract<ViewerResponse, { kind: 'map' }>['borrowedSounds']): Promise<MatchAssets['sound']> => {
    const id = ++ids;
    // LW-MUSIC-PCM16: the lightweight match keeps its round music as PCM16 too (`./soundData` `storedStreamOf`).
    return ask({ kind: 'sound', id, source, path, archive, ...(leanXboxAudio() ? { compactStreams: true } : {}),
      ...soundLendRequest(snowFootsteps, borrowed) }).then((r) => {   // SNOW-STEPS-LEND: one lend list
      const data = sounds.get(id);
      sounds.delete(id);
      return data && r?.kind === 'soundLoops' ? { data, loops: r.loops } : null;
    });
  };
  // DAY-8: one load kept, by its mission AND its told variant (`variant`, absent for the map as decoded).
  let kept: { mission: string; variant: MatchVariant | undefined; assets: Promise<MatchAssets | null>; failed: boolean } | null = null;
  const keeps = (mission: string, variant: MatchVariant | undefined): boolean => kept?.mission === mission && kept.variant === variant;
  const load = (mission: string, variant?: MatchVariant, retryFailed = false): Promise<MatchAssets | null> => {
    if (disposed) return Promise.resolve(null);
    if (keeps(mission, variant) && (!retryFailed || !kept!.failed)) return kept!.assets;
    if (cancelSupersededLoads) {
      generation++;
      if (kept) noteXboxMemory('match-load-cancelled');
      // XBOX-790-LOADDIAG (an instrument): a load superseded, as a stage of the diagnostic's load.
      if (kept) noteLoadStage('cancelled');
      kept = null;
      stopWorker();
    }
    const mine = generation;
    const stale = (): boolean => disposed || mine !== generation;
    // XBOX-790-LOADDIAG (an instrument): a decode begun (not the kept mission's), as a stage of the diagnostic's load.
    noteLoadStage('decode');
    const path = missionMapPath(mission);
    noteXboxMemory('match-load', { map: path?.match(/([^/]+)\.ZDB$/i)?.[1] });
    const assets: Promise<MatchAssets | null> = path === null ? Promise.resolve(null) : (async () => {
      const revision = variant === 'xmas' ? CROSSROADS_XMAS_REVISION : undefined;
      if (variant === 'xmas' && !revision) throw new Error('Frostroads data unavailable');
      const mapRequest = ask({ kind: 'load', id: ++ids, source, path, ...(revision ? { crossroadsXmasRevision: revision } : {}) });
      // On Xbox no animation/effect/audio decode is queued until its predecessor settles. A failed map starts none.
      // Other devices retain their concurrent loading path.
      let m: ViewerResponse | null, p: ViewerResponse | null;
      if (serialWorkerRequests) {
        m = await mapRequest;
        if (stale() || m?.kind !== 'map') return null;
        p = await ask({ kind: 'play', id: ++ids, source, clips: MATCH_CLIPS });
      } else {
        [m, p] = await Promise.all([mapRequest, ask({ kind: 'play', id: ++ids, source, clips: MATCH_CLIPS })]);
      }
      if (stale() || m?.kind !== 'map') return null;
      // DAY-8: the told variant's profile read beside the effects and the sound, applied before the assets are made.
      if (m.crossroadsXmasRevision !== revision) throw new Error('Frostroads worker revision mismatch');
      const told = variant === undefined || variant === 'xmas' ? null : matchVariant(m.map, variant);
      const effectRequest = ask({ kind: 'effects', id: ++ids, source, path: m.map.path, archive: m.map.archive,
        ...(m.borrowedEffects?.length ? { borrow: m.borrowedEffects } : {}) });
      let e: ViewerResponse | null, sound: MatchAssets['sound'];
      if (serialWorkerRequests) {
        e = await effectRequest;
        if (stale()) return null;
        sound = await askSound(m.map, m.borrowedSounds);
      } else {
        [e, sound] = await Promise.all([effectRequest, askSound(m.map, m.borrowedSounds)]);
      }
      if (stale()) return null;
      const map = told ? await told : m.map;
      if (stale()) return null;
      return { map, clips: p?.kind === 'play' ? p.data : null, effects: e?.kind === 'effects' ? e.data : null, sound };
    })();
    // PR #631, the Xbox preset only (`releaseWorkerAfterLoad`): the worker let go once this load is in and no request
    // waits -- checked in the same turn as the terminate, so a request asked before it (another mission's load still
    // in flight) keeps the worker until its own settle, and one asked after it makes a fresh worker (`ask`).
    if (releaseWorkerAfterLoad) {
      const idle = (): void => { if (!stale() && worker && waiting.size === 0) { stopWorker(); } };
      void assets.then(idle, idle);
    }
    kept = { mission, variant, assets, failed: false };
    // Internal prepare/mount handoffs reuse a failure. Only an explicit public load retries it: restarting here would
    // decode again while the handoff creates its renderer, adding precisely the overlap the Xbox path must avoid.
    // XBOX-790-LOADDIAG review M1 (an instrument): the kept load failed -- no mount comes of it: the diagnostic's lane closed.
    void assets.then((result) => { if (result === null && kept?.assets === assets) { kept.failed = true; noteLoadClosed(); } });
    return assets;
  };
  // IP3 (`LOAD_REPORT_AT_PREPARED_READING`): one match prepared ahead of its mount (`prepare`) -- the mount's own stage 1
  // (`prepareMount`), not a sibling of it -- or one being prepared.
  let prepared: PrepareJob | null = null;
  let preparing: PrepareJob | null = null;
  /** A job let go: its prepared mount's own teardown (`PreparedMount.drop`: the renderer, the canvas, the world, all of it). */
  const letGo = (job: PrepareJob): void => {
    job.stale = true;
    job.offLost();
    const m = job.mount;
    job.mount = null;
    m?.drop();
  };
  /** The prepared match let go, and one in the making at once (the review's F1: a compile that never ends keeps nothing). */
  const drop = (): void => {
    const jobs = [preparing, prepared];
    preparing = null;
    prepared = null;
    for (const job of jobs) if (job) letGo(job);
  };
  /** DAY-8: a prepare job is of one mission AND one told variant; a prepared mount of another variant is not taken. */
  const jobOf = (job: PrepareJob | null, mission: string, variant: MatchVariant | undefined): job is PrepareJob => job?.mission === mission && job.variant === variant;
  const prepare = (mission: string, variant?: MatchVariant): Promise<void> => {
    if (options.hdPack?.()) return Promise.resolve();   // the review's F3: the world waits for the mount's HD collect
    if (jobOf(prepared, mission, variant)) return Promise.resolve();
    if (jobOf(preparing, mission, variant)) return preparing.done;
    drop();
    const job: PrepareJob = { mission, variant, mount: null, done: Promise.resolve(), stale: false, audio: false, offLost: () => {} };
    job.done = (async (): Promise<void> => {
      const a = await load(mission, variant).catch(() => null);
      const doc = options.doc ?? globalThis.document;
      if (!a || !doc || job.stale) { if (preparing === job) preparing = null; return; }
      let settle: (ok: boolean) => void = () => {};
      const ready = new Promise<boolean>((res) => { settle = res; });
      const audio = options.audio?.();
      try {
        job.mount = prepareMount(doc.body, {
          assets: Promise.resolve(a), renderer: options.renderer ?? pageRenderer, hidden: true, prepared: (ok) => { settle(ok); },
          ...(options.picture ? { picture: options.picture } : {}), ...(options.shape ? { shape: options.shape } : {}), ...(options.win ? { win: options.win } : {}),
          ...(audio ? { audio } : {}), ...(options.side ? { side: options.side } : {}),
        });
        job.audio = audio !== undefined;
      } catch (e) {
        console.warn('the match could not be prepared:', e instanceof Error ? e.message : String(e));
        audio?.release();
        settle(false);
      }
      // N1 (5d's ruling): a context lost on the prepared canvas before a mount takes it lets the prepared match go (the
      // mount then makes its own renderer) -- the one way, with a mount that cannot take it, a kept prepare is dropped.
      const canvas = job.mount?.canvas;
      if (canvas) {
        const lost = (): void => {
          if (prepared === job) prepared = null;
          if (preparing === job) preparing = null;
          letGo(job);
        };
        canvas.addEventListener('webglcontextlost', lost);
        job.offLost = () => { canvas.removeEventListener('webglcontextlost', lost); };
      }
      const ok = await ready;
      if (preparing !== job) return;                   // let go meanwhile (its teardown ran), or taken by a mount (N1)
      preparing = null;
      if (ok) prepared = job;
      else letGo(job);                                 // its renderer would not come: nothing kept
    })();
    preparing = job;
    return job.done;
  };
  /**
   * The job a mount of `o`'s mission takes: prepared, or still preparing past the load's bound (N1:
   * `PREPARE_WAIT_BOUND_ADAPTATION` keeps it for the mount) -- under the stage-1 inputs the mount is given (F3: never
   * under the HD picture; the same window and picture; the hand-off's audio, if any, only where the prepare has its own).
   */
  /**
   * The review's finding 3: the HD picture chosen in the lobby while a match is prepared or being prepared lets it go at
   * once -- the mount would refuse it (F3), and its own `picture.observe` would start the HD pack (the collect and the
   * served pack's fetches) for nothing. Watched from the loader's making, so this observer is told before any prepared
   * match's own (made later; the keeper tells its observers in the order they came); that one, still told from the
   * keeper's copy, is the gone mount's and does nothing.
   */
  const offPicture = options.picture?.observe(() => { if ((prepared || preparing) && options.hdPack?.()) drop(); }) ?? ((): void => {});
  /**
   * VS-6 (VS.R4, a browser adaptation): a next-match row (antialias, graphics, power preference) changed while a match is
   * prepared or being prepared lets it go -- its renderer was made with the old choice -- and prepares the same mission
   * again, its renderer made with the new one (`pageRenderer` reads the keeper at the mount). A running match is no job
   * of the loader's (taken by its mount), so its renderer is left alone; the next mount reads the new value.
   */
  const nextMatchKeeper = videoSettingsKeeperV2();
  let nextMatch = nextMatchOf(nextMatchKeeper.get());
  const offNextMatch = nextMatchKeeper.observe((v) => {
    const now = nextMatchOf(v);
    if (now === nextMatch) return;
    nextMatch = now;
    const job = prepared ?? preparing;
    if (!job) return;
    drop();
    void prepare(job.mission, job.variant);
  });
  const takes = (o: Omit<MatchMountOptions, 'assets'>): PrepareJob | null => {
    const job = [prepared, preparing].find((j) => jobOf(j, o.handOff.mission, o.handOff.welcome?.variant) && j.mount !== null) ?? null;
    if (!job || options.hdPack?.()) return null;
    if (o.win !== undefined && o.win !== options.win) return null;
    if (o.picture !== undefined && o.picture !== options.picture) return null;
    if (o.shape !== undefined && o.shape !== options.shape) return null;   // VIDEO-SHAPE: as the picture
    if (o.audio !== undefined && !job.audio) return null;
    if (o.renderer !== undefined || o.brighten !== undefined || o.forgeLighting !== undefined || o.forgeMount !== undefined || o.gameMode !== undefined || o.extraWorld !== undefined) return null;
    return job;
  };
  return {
    load: (mission, variant) => { if (!keeps(mission, variant)) drop(); return load(mission, variant, true); },
    prepare,
    holds: (mission, variant) => (jobOf(prepared, mission, variant) ? 'prepared' : jobOf(preparing, mission, variant) ? 'preparing' : null),
    // XBOX-790-LOADDIAG review M1 (an instrument): the front end's drop -- the lobby left, or a load ended with no match
    // started -- closes the diagnostic's lane; the loader's own drops (a load or a prepare after them) do not.
    dropPrepared: () => { drop(); noteLoadClosed(); },
    reseat: () => { (prepared ?? preparing)?.mount?.reseat(); },
    mount: (target, o) => {
      const job = takes(o);
      // Nothing prepared to take: the mount as before (the loader's renderer seam, when given, its default).
      if (!job?.mount) { drop(); return mountMatch(target, { ...(options.renderer ? { renderer: options.renderer } : {}), ...o, assets: load(o.handOff.mission, o.handOff.welcome?.variant) }); }
      // The prepared match taken whole: its stage 1 done (or still warming, N1), the hand-off's options attached to it --
      // its canvas shown, `join()` run; its close and release are its own (its canvas its own, removed by its teardown).
      const m = job.mount;
      job.mount = null;
      job.offLost();
      if (prepared === job) prepared = null;
      if (preparing === job) preparing = null;
      drop();                                          // any other mission's
      if (job.audio) o.audio?.release();               // the hand-off's audio unused: the prepared match plays on its own
      return m.attach(target, o);
    },
    dispose: () => { disposed = true; generation++; offPicture(); offNextMatch(); drop(); stopWorker(); kept = null; noteLoadClosed(); },   // M1: the lane closed
  };
}

/** IP3: a prepare of one mission (`MatchLoader.prepare`): its prepared mount once made, its settle, whether it was let go. */
interface PrepareJob {
  mission: string;
  /** DAY-8: the told variant it was prepared with; absent, the map as decoded. */
  variant: MatchVariant | undefined;
  mount: PreparedMount | null;
  done: Promise<void>;
  stale: boolean;
  /** The prepare made the match's audio (`MatchLoaderOptions.audio`). */
  audio: boolean;
  /** The lost-context listener off its canvas (N1). */
  offLost: () => void;
}
