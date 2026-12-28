/**
 * Where the page's storage is composed (PLAT-24, PLAT-25; research 99 §2-§4, §7): the browser's objects -- `localStorage`,
 * `sessionStorage`, `indexedDB`, `navigator.storage` -- are named here, and only here, and handed to `@s2u/card`, which
 * never names them (W6.R2). Every page module reads and writes its keys through `pageSettings` (or `tabSettings`).
 *
 * The page's keys **migrate in place** (W6.R5, the owner 2026-10-01: migrate): they are per-viewer conveniences, which
 * stay on localStorage (MISSION R7; the PLAT-24 block; research 99 §2), so the settings path reads each under the name it always had. A
 * visitor's stored choices are read as before, the old keys are never moved or removed, and there is nothing to import
 * twice. Two keys are not the page's: `s2u.mp.name`, which OPT-04 migrated into the card's persona NAME (read once,
 * left in place) -- from then on the front end reads the persona alone, and the key is `/testroom`'s development name
 * (its W3.R12 field, the name its matches send, the e2e specs' seeding; LATER 26, struck: kept by the merge controller's
 * call) -- and `s2u.armory.v1.*`, left for the task
 * that moves it onto the card (OPT-20, `WeapProfile_%d.dat`; `armory.ts`). The tab's session token
 * (`./net/session`, sessionStorage) has its own guarded injection and stays there.
 */
import { CardSlots, IdbStore, Settings, StoreError, storeError, type FailureReport, type WriteResult } from '@s2u/card';
import { linkedWire } from './linkedWire';
import type { TipStore } from './mobileTip';

/** The map remembered from the last visit (`main.ts` `wantedArchive`). */
export const LAST_MAP_KEY = 's2u.viewer.lastMap';
/** FORGE (`./forge/page`): the layout autosaved, and the view's switches -- the names as first written (migrate in place). */
export const FORGE_LAYOUT_KEY = 's2u-forge-layout';
export const FORGE_VIEW_KEY = 's2u-forge-view';
/** FORGE (`./forge/savesStore` `writeOnHide`): a closing page's last autosave, until the next open has it in the database. */
export const FORGE_LAYOUT_ON_HIDE_KEY = 's2u-forge-layout-on-hide';
/** FORGE (FUI-1, `./forge/shell/panel`): which of the Forge's registered panels are open, one record (a browser adaptation). */
export const FORGE_PANELS_KEY = 's2u-forge-panels';
/** FORGE (`./forge/shell/dockShell`): the workbench's tree -- its splits, groups, tabs and sizes, the closed panels' places. */
export const FORGE_DOCK_LAYOUT_KEY = 's2u-forge-dock';

/**
 * Every key the page keeps (research 99 §4, the inventory). `pageStore.test.ts` holds the viewer's sources to it: a new
 * `s2u.viewer.*` key is added here, or the test fails.
 */
export const PAGE_SETTING_KEYS: readonly string[] = [
  's2u.viewer.mobileLayout.v1',      // mobileLayout.ts: touch positions, separately for portrait and landscape
  's2u.viewer.touchControls',        // touchControlsSetting.ts: Options > Mobile > Touch controls (auto / off)
  's2u.viewer.recom',                // features.ts PLAY_KEY: the Mode (Play / Explore)
  's2u.viewer.online',               // online.ts ONLINE_KEY: Online's choice
  's2u.viewer.rules',                // rules.ts RULES_KEY: the test room's Rules setting (OT.R71)
  's2u.viewer.controlsTab',          // controlsList.ts CONTROLS_TAB_KEY: the Controls popover's tab
  's2u.viewer.panelOpen',            // ui.ts: the settings panel open or folded
  's2u.viewer.graphicsBackend',      // graphicsBackend.ts: automatic, WebGL2 compatibility, Xbox preset or WebGPU, read at renderer creation
  's2u.viewer.xboxPickAsked',        // xboxSetup.ts XBOX_PICK_ASKED_KEY: the question about a saved Xbox pick on another device was answered (XBOX-PICK-WRONG)
  's2u.viewer.graphicsDemoted',      // graphicsDemotion.ts GRAPHICS_DEMOTED_KEY: why Automatic was set to WebGL2 after a WebGPU error (WG-7)
  's2u.viewer.look',                 // ui.ts: the picture (ps2 / modern)
  's2u.viewer.picture',              // picture.ts PICTURE_KEY: the front end's picture, VIDEO MODE's (OT.R79: modern / ps2 / experimental)
  's2u.viewer.shape',                // shape.ts SHAPE_KEY: the match canvas's shape, fill / 4:3 / 4:3-stretched (VIDEO-SHAPE, a browser adaptation)
  's2u.viewer.lightweightMatch',     // lightweightMatchOptIn.ts LIGHTWEIGHT_MATCH_KEY: the match engine, '1' lightweight / '0' standard / else the class's default (Options > Display "Match engine", the Xbox class only)
  's2u.viewer.ps2ProfilePrior',      // picture.ts PS2_PROFILE_PRIOR_KEY: the Xbox class's own rows kept while #810's PS2 shortcut holds
  's2u.viewer.detailDistance',       // detailDistance.ts DETAIL_DISTANCE_KEY: the detail distance factor, launcher Options and the Forge (PF.R60)
  's2u.viewer.volume',               // ui.ts: the page's volume slider
  's2u.viewer.muted',                // ui.ts: the page's mute
  's2u.viewer.mouseLook',            // ui.ts: the mouse look's options (JSON)
  's2u.viewer.mobileTipDismissed',   // mobileTip.ts: the phone's tip, dismissed for good
  's2u.viewer.mobileTipSeen',        // mobileTip.ts: the tip shown this visit (sessionStorage)
  's2u.viewer.showFps',              // matchFps.ts FPS_SHOWN_KEY: the match's SHOW FPS readout on or off (cq41E0VR, a browser adaptation)
  's2u.viewer.video',                // videoSettings.ts VIDEO_SETTINGS_KEY: render scale and shadows, one JSON value (CPS.R7, a browser adaptation)
  's2u.viewer.video2',               // videoSettings.ts VIDEO_SETTINGS_KEY_V2: the video settings v2, one JSON value (VS-1, a browser adaptation)
  's2u.viewer.videoAuto',            // autoQuality.ts VIDEO_AUTO_KEY: Automatic's first-match probe result, one JSON value (VS-7, a browser adaptation)
  's2u.viewer.clanTagsInLabels',     // clanTagOption.ts CLAN_TAGS_KEY: clan tags in the in-play name labels, shown / hidden (PSR-5, R4P.R11, a browser adaptation)
  's2u.viewer.nameTags',             // nameTags.ts NAME_TAGS_KEY: the teammates' name tags' look, original / modern (SS-2, H422 (a), a browser adaptation)
  's2u.viewer.rangeReadout',         // rangeReadout.ts RANGE_READOUT_KEY: the info box's range readout, off / on (HUD-ALIVE C, OT.R117, a browser adaptation)
  's2u.viewer.joinLeaveLine',        // joinLeaveLine.ts JOIN_LEAVE_LINE_KEY: the join and leave lines on the message window, off / on (PRS-888, a browser adaptation)
  's2u.viewer.hudLayout.v1',         // hudPreferences.ts: the browser's in-match HUD positions, sizes and global scale
  's2u.viewer.roundScore',           // roundScore.ts ROUND_SCORE_KEY: the rounds won on the in-round HUD and the round screens, off / on (HUD-ROUND-SCORE, OT.R237 (3), a browser adaptation)
  's2u.viewer.crosshairColour',      // crosshairColour.ts CROSSHAIR_COLOUR_KEY: the reticle's resting colour, original / white / ... / custom (CROSSHAIR-COLOUR, a browser adaptation)
  's2u.viewer.crosshairCustom',      // crosshairColour.ts CROSSHAIR_CUSTOM_KEY: the player's own resting colour under Custom, a hex code '#rrggbb' (CROSSHAIR-COLOUR, a browser adaptation)
  's2u.viewer.mapBrightness',        // mapBrightness.ts MAP_BRIGHTNESS_KEY: the per-map brightness over BRIGHTNESS, `{ archive: percent }` JSON, a day or night version's under its own key (LATER 1666, HS-080, a browser adaptation)
  's2u.viewer.quickSlots',           // quickSlotsStore.ts QUICK_SLOTS_KEY: the stored quick slots per map and side, `{ "MAP.side": { l1, l2 } }` JSON (QSP.R7, a browser adaptation)
  's2u.viewer.saturation',           // pictureSaturation.ts PICTURE_SATURATION_KEY: the picture's Saturation, '0.00'..'1.60' in 0.02, '1.00' the game's own (LATER 1899, a browser adaptation)
  's2u.viewer.ambienceVolume',       // ambienceVolume.ts AMBIENCE_VOLUME_KEY: the ambience's own volume, '50'..'100' by tens (v0.4.26's '0'..'40' read as '50'), '100' unset (LATER 1177(b), a browser adaptation)
  's2u.graphicsAutoReloadAt',        // graphicsLost.ts GRAPHICS_AUTO_RELOAD_STAMP_KEY: the last automatic graphics reload's time, this tab only (sessionStorage; N-03, a browser adaptation)
  's2u.graphicsAutoReloadCount',     // graphicsLost.ts GRAPHICS_AUTO_RELOAD_COUNT_KEY: the tab's automatic graphics reloads, capped (sessionStorage; N-03, a browser adaptation)
  's2u.viewer.streamer.on',          // streamerMode.ts STREAMER_KEYS.on: Streamer mode on / off (STREAMER-P1, OT.R152, a browser adaptation)
  's2u.viewer.streamer.voiceIn',     // streamerMode.ts STREAMER_KEYS.voiceIn: Voice from others
  's2u.viewer.streamer.myVoice',     // streamerMode.ts STREAMER_KEYS.myVoice: My voice
  's2u.viewer.streamer.chatIn',      // streamerMode.ts STREAMER_KEYS.chatIn: Chat from others
  's2u.viewer.streamer.details',     // streamerMode.ts STREAMER_KEYS.details: Room and account details, shown / hidden
  's2u.viewer.streamer.saved',       // streamerMode.ts STREAMER_KEYS.saved: the sub-rows kept while the mode is On (JSON), restored at Off
  's2u.viewer.pressureOrder',        // pressurePad.ts PRESSURE_ORDER_KEY: the DualShock 3 reader's settled button order per device, one JSON value (LATER 2018, a browser adaptation)
  's2u.viewer.glowScale',            // glowScale.ts GLOW_SCALE_KEY: the flashbang glow target's scale, auto / full / half (GLOW-STEPDOWN, a browser adaptation)
  's2u.startup.v1',                  // startupSettings.ts SETUP_KEY: the setup page's prefix
  's2u.startup.v1.pad.selection',    // setupPad.ts PAD_SELECTION_KEY (a pad's own profile is `s2u.startup.v1.pad.<id JSON>`, controllerInput.ts)
  's2u.startup.v1.stanceMode',       // startupSettings.ts STANCE_MODE_KEY: the Stance mode, the prone-pop or Separate (PP-5)
  's2u.startup.v1.autoStepUp',       // startupSettings.ts AUTO_STEP_UP_KEY: the Automatic step-up, 'off' / 'on', absent read as on (the owner's setting, a browser row)
  's2u.startup.v1.pad.overlay',      // modern/overlay/binding.ts OVERLAY_BUTTON_KEY: the overlay's opening button (MU2-16, a browser adaptation)
  's2u.startup.v1.pad.extras',       // padExtras.ts PAD_EXTRAS_PREFIX: a pad profile's extra binds, `.pad.extras.<id JSON>` (h59U9CLb, a browser adaptation)
  's2u.startup.v1.padTeachDeclined', // padBinding.ts TEACH_DECLINED_PREFIX: an unrecognised pad's teach pass skipped, `.padTeachDeclined.<id JSON>` (LATER 2019, a browser adaptation)
  's2u.startup.v1.padTeachDraft',    // padBinding.ts TEACH_DRAFT_PREFIX: a declined pad's rows bound so far, a layout as JSON, `.padTeachDraft.<id JSON>` (LATER 2019 half 2, a browser adaptation)
  's2u.startup.v1.mic',              // gameMicrophone.ts MIC_DEVICE_KEY: the chosen input device
  's2u.startup.v1.mic.enabled',      // gameMicrophone.ts MIC_ENABLED_KEY: use in game
  's2u.viewer.profanityFilter',      // profanityFilter.ts PROFANITY_FILTER_KEY: other players' chat masked: off / slurs / on = all listed words (PSR-6, R4P.R11, a browser adaptation)
  's2u.uiGpu',                       // uiGpuSwitch.ts UI_GPU_KILL_STORAGE_KEY: the GPU menus' support-only kill, 'off' (GM-10, GM.R13)
  's2u.launch.v1.testroom',          // launchSettings/presets.ts presetKey: /testroom's launch presets (PTT-9, a development build's)
  's2u.launch.v1.playtest',          // launchSettings/presets.ts presetKey: /playtest's launch presets (PTT-9, a development build's)
  LAST_MAP_KEY,
  FORGE_LAYOUT_KEY,                  // forge/page.ts: the layout autosaved (a recipe); since R3-B read once, moved to forge/savesStore.ts
  FORGE_LAYOUT_ON_HIDE_KEY,          // forge/savesStore.ts: a closing page's last autosave, removed once the next open has it in the database
  FORGE_VIEW_KEY,                    // forge/page.ts: the view panel's switches
  FORGE_PANELS_KEY,                  // forge/shell/panel.ts: the docks' panels open or folded (FUI-1)
  FORGE_DOCK_LAYOUT_KEY,             // forge/shell/dockShell.ts: the workbench's docking tree (the owner, 2026-11-11)
  'forge.inspector.transform.open',  // forge/panels/inspectorPanel.ts: the Inspector's Transform section open or folded
  'forge.inspector.properties.open', // forge/panels/inspectorPanel.ts: the Inspector's Properties section open or folded
  'forge.inspector.surface.open',    // forge/panels/surfaceInspector.ts: Geometry mode's Surface section open or folded (Collision layer)
  's2u-forge-favourites',            // forge/favourites.ts FAVOURITES_KEY: the starred props
  's2u-forge-object-favourites',     // forge/favourites.ts OBJECT_FAVOURITES_KEY: the starred tiles of the other tabs
  's2u-forge-assets-browser',         // forge/page.ts: the Assets tab's list/grid mode and tile size (a browser adaptation)
  's2u-forge-mode-docks',            // forge/page.ts FORGE_MODE_LAYOUTS_KEY: Object and Modelling mode's own dock layouts (a browser adaptation)
  's2u-forge-object-view',           // forge/page.ts FORGE_OBJECT_VIEW_KEY: Object mode's Display and Overlays settings while in Modelling (a browser adaptation)
  's2u-forge-shortcuts',             // forge/shortcuts.ts STORE_KEY: the editor's customised shortcut keys (public PR #5, a browser adaptation)
  's2u-forge-program-sidebar',       // forge/panels/scriptGraph.ts LEGEND_KEY: the script graph's legend width (public PR #5, a browser adaptation)
  's2u-forge-tool-settings',         // forge/geometry/editor.ts TOOL_SETTINGS_KEY: the Edit tools' settings (public PR #5, a browser adaptation)
  's2u-forge-shape-settings',        // forge/geometry/editor.ts SHAPE_SETTINGS_KEY: Create's shape settings (public PR #5, a browser adaptation)
  'forge.aiNav',                     // forge/page.ts AI_NAV_KEY: AI Navigation's overlay switches (public PR #5, a browser adaptation)
  'forge.agent.pairedClients',       // agent/setup.ts AGENT_PAIRED_CLIENTS_KEY: the agents this browser paired once; their setup folds (AX-U)
  'forge.agent.resume',              // agent/connection.ts AGENT_RESUME_KEY: the gateway's one-time resume ticket, this tab only (sessionStorage, AX-9)
  'forge.agent.gateway',             // agent/setup.ts AGENT_GATEWAY_KEY: the connection service's address, the Connect moment's field (LATER 423, FP-14)
  'forge.agent.remembered',          // agent/remembered.ts AGENT_REMEMBERED_KEY: the agents this browser remembers, their last grants (AX-10, a browser adaptation)
  's2u.testroom.mods.v1',            // mods/store.ts MODS_PRESENT_KEY: this browser keeps a test-room mod (the store opens only then)
  's2u.packs.enabled.v1',            // packs/modsState.ts PACKS_ENABLED_KEY: a texture pack is chosen in MODS (B206 ML-1; ML-10 F2)
  's2u.packs.models.v1',             // packs/modsState.ts MODELS_ENABLED_KEY: a model slot is on in MODS (B206 ML-10 F2)
  's2u-forge-saves',                 // forge/saves.ts FORGE_SAVES_KEY: named layouts; since R3-B read once, moved to forge/savesStore.ts
  's2u-forge-saves-aside',           // forge/saves.ts FORGE_SAVES_ASIDE_KEY: a saved list this build cannot read, set aside
  's2u-forge-layout-aside',          // forge/saves.ts FORGE_AUTOSAVE_ASIDE_KEY: an autosave this build cannot read, set aside (LATER 193)
  // forge/savesStore.ts RECOVERED_SUFFIX (FCW-07a part 2, R3-B): each list above as it was when it moved into the forge's
  // IndexedDB store (`s2u-forge`), kept once and never deleted; the four keys above are cleared once moved
  's2u-forge-saves-recovered-v3',
  's2u-forge-saves-aside-recovered-v3',
  's2u-forge-layout-recovered-v3',
  's2u-forge-layout-aside-recovered-v3',
  's2u.console.v1.sounds',           // console/adapters/options.ts CONSOLE_KEYS.sounds: the launcher's UI sounds on or off (CX-52)
  's2u.console.v1.soundVolume',      // console/adapters/options.ts CONSOLE_KEYS.soundVolume: their volume (CX-52)
  's2u-forge-lobby-window',          // forge/lobby/window.ts FORGE_LOBBY_WINDOW_KEY: the lobby popup's place and size
  's2u.console.agreement.v1',        // console/adapters/session.ts AGREEMENT_ACCEPTED_KEY: the accounts' agreement accepted (AGREEMENT-ONCE)
  's2u.console.privacy.v1',          // console/adapters/session.ts PRIVACY_SEEN_KEY: notice shown per account and server
  's2u.console.forgetPending.v1',    // rememberForget.ts FORGET_PENDING_KEY: a deleted profile's forget central did not answer, one mark a name (LATER 2355)
  's2u.console.remember.v1',         // rememberChoice.ts REMEMBER_CHOICE_KEY: the last choice at "Remember me", '1' or '0' (ROLLING-SIGN-IN)
  's2u.console.kicked.v1',           // kickedMark.ts KICKED_KEY: staff kicked this browser's session; no load signs in by itself until a sign-in by hand (ROLLING-SIGN-IN part C)
  's2u.xboxDiagnostics.current.v1', // xboxDiagnostics: bounded opt-in local trace
  's2u.xboxDiagnostics.failure.v1', // last failed trace, preserved across reload
  's2u.xboxDiagnostics.programs.v1', // xboxProgramTrace.ts XBOX_PROGRAMS_CURRENT_KEY: the match's programs and freezes, only under ?xboxdiag=1
  's2u.xboxDiagnostics.programs.previous.v1', // xboxProgramTrace.ts XBOX_PROGRAMS_HISTORY_KEY: the matches before it
  's2u.replay.camera.v1',            // modern/replays/cameraChoice.ts REPLAY_CAMERA_KEY: the replay viewer's camera choice (RV2-06, RV2.R1)
  's2u.replay.roundPause.v1',        // modern/replays/roundCard.ts REPLAY_ROUND_PAUSE_KEY: pause at a round end, replays only (LUI-18, OT.R221)
  's2u.replay.stats.v1',             // modern/replays/statsSwitch.ts REPLAY_STATS_KEY: the replay viewer's Stats switch, the spectator panel shown or hidden (REPLAY-STATS)
  's2u.replay.clipSize.v1',          // modern/replays/clips.ts REPLAY_CLIP_SIZE_KEY: the size a replay clip is recorded at (REPLAY-CLIPS)
  's2u.xbtest.noHostages',          // xboxPrototype/matchLoader.ts NO_HOSTAGES_TEST_KEY: a development build's test switch, '1' draws no hostages on the Xbox Lite page
  's2u.cfb.bodymerge',              // bodyMerge.ts BODY_MERGE_SWITCH: a development build's switch (CFB H8 + P-1b, on by default), '0' turns the body merge off
  's2u.cfb.heldmerge',              // heldMerge.ts HELD_MERGE_SWITCH: a development build's switch (XBOX-PERF piece 1, on by default), '0' turns the held weapon's order and merge off
  's2u.cfb.worldmerge',             // worldMerge.ts WORLD_MERGE_SWITCH: a development build's switch (XBOX-PERF piece 5, on by default), '0' turns a single placement's runs of packets off
  's2u.cfb.lodpool',                // lodPool.ts LOD_POOL_SWITCH: a development build's switch (CFB H7) pooling the resting LOD placements, two values: '1' the BAKED pool (positions baked on the CPU, not the unpooled draw), 'gapless' the exact pool
  's2u.menu.left.v1',               // menuAddress.ts MENU_ADDRESS_SLOT: the menu places this browser's page last wrote into its own address, places only (S2U-322, a browser adaptation)
  ...(linkedWire()?.keys ?? []),     // linkedWire.ts: what a linked profile's sign-in keeps in the tab, where this build has one
];

/** A report that warns at a page's first storage failure (one line, not one per write) and counts them all. */
export function reportOnce(warn: (message: string) => void = (m) => console.warn(m)): FailureReport & { failures(): number } {
  let failures = 0;
  const report = (error: StoreError): void => {
    if (failures++ === 0) warn(`[storage] ${error.message}; this page's settings are kept for this visit only (${String(error.cause ?? '')})`);
  };
  return Object.assign(report, { failures: () => failures });
}

/** The page's report: every settings and card failure of this page goes here. */
export const pageReport = reportOnce();

/** The page's own settings, on localStorage (asked for at each call: in some browsers reaching it throws). */
export const pageSettings = new Settings(() => globalThis.localStorage, pageReport);

/**
 * LATER 1795 (a browser adaptation): every key this browser's localStorage holds, for the settings export
 * (`./settingsTransfer`), which finds each pad profile (`s2u.startup.v1.pad.<id JSON>`, one per pad ever bound) only so.
 * The storage is asked for at the call; absent, or reaching or reading it throwing, lists nothing.
 */
export function pageSettingKeys(storage: () => Pick<Storage, 'length' | 'key'> | null | undefined = () => globalThis.localStorage): string[] {
  try {
    const s = storage();
    if (!s) return [];
    const out: string[] = [];
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k !== null) out.push(k); }
    return out;
  } catch { return []; }
}

/** The same guarded storage boundary for an instrument mounted in a supplied window. */
export function pageSettingsFor(win: Pick<Window, 'localStorage'>): Settings {
  return new Settings(() => win.localStorage, pageReport);
}

/** `pageSettingsFor` a window that may be a test's stand-in with no storage: null then, and nothing is reported. */
export function windowSettings(win: object): Settings | null {
  return 'localStorage' in win ? pageSettingsFor(win as Pick<Window, 'localStorage'>) : null;
}

/** The tab's settings, on sessionStorage (the phone tip's "shown this visit"). */
export const tabSettings = new Settings(() => globalThis.sessionStorage, pageReport);

/** The tab's settings of a supplied window (`pageSettingsFor`'s rule): the launcher's, or the overlay's frame over it. */
export function tabSettingsFor(win: Pick<Window, 'sessionStorage'>): Settings {
  return new Settings(() => win.sessionStorage, pageReport);
}

/** A `TipStore` (`./mobileTip`) over a settings path: guarded both ways, a failed write already reported. */
export function tipStoreOf(settings: Settings): TipStore {
  return {
    get: (key) => settings.get(key),
    set: (key, value) => { settings.set(key, value); },
  };
}

/** The map remembered from last time, or null. */
export function readLastMap(settings: Settings = pageSettings): string | null {
  return settings.get(LAST_MAP_KEY);
}
export function writeLastMap(archive: string, settings: Settings = pageSettings): WriteResult {
  return settings.set(LAST_MAP_KEY, archive);
}

/**
 * **The memory card** (the owner's ruling R7, 2026-10-01; PLAT-25; research 99 §7): two virtual slots, one JSON record
 * each, on the page's localStorage (`s2u.card.v1.slot1`, `s2u.card.v1.slot2`). The storage is asked for at each
 * operation (reaching it throws in some browsers; none reads as no card in both slots). A save the browser refuses
 * goes to the page's report as well as to its caller. Its users are PLAT-26's libmc and OPT-07's card control.
 */
export const pageCard = new CardSlots(() => globalThis.localStorage, pageReport, { now: () => Date.now() });

/**
 * **Parked: not the card's store.** PLAT-24's IndexedDB `ByteStore`, with the browser's `StorageManager` for the quota.
 * R7 put the card on localStorage (`pageCard` above); the owner parked this backend (R7 spec §7, amendment 4) for
 * expansion data that outgrows localStorage. Nothing calls it today. A browser without IndexedDB (or one that refuses
 * it) gets a store that reads empty and refuses writes as `unavailable`.
 */
export function openParkedIdbStore(): IdbStore {
  let factory: IDBFactory | undefined;
  let quota: StorageManager | undefined;
  try { factory = globalThis.indexedDB; } catch { /* reaching it threw: no store */ }
  try { quota = globalThis.navigator?.storage; } catch { /* no estimate */ }
  return new IdbStore(factory, { quota, report: pageReport });
}

/**
 * **The page's records** (disc-access plan DA-7, DA-8; research 306 §3): what the page keeps in IndexedDB that is not
 * bytes and not a setting -- the remembered disc's `FileSystemHandle` (`./discMemory`; the browser stores a handle by
 * structured clone, which localStorage cannot hold), for DA-8 the stored copy's record, and for DX-1 the extraction's.
 * A **browser adaptation** (DA.R2, DA.R3): the original reads its own disc; nothing here is the game's, and no file
 * of the disc leaves the player's machine. Its own
 * database, `PAGE_RECORDS_DB`, beside the parked card store's (`s2u.card`, `openParkedIdbStore`), with one object store
 * keyed by slot name; a slot not in `PAGE_RECORD_SLOTS` is refused, so every record the page keeps is listed here.
 * Each call opens the database and closes it after: a disc is remembered or read a few times a visit, so no connection
 * is held across a tab's life (and none blocks another tab's).
 */
export const PAGE_RECORDS_DB = 's2u.page';
/** Its schema version: 1, one object store. */
export const PAGE_RECORDS_VERSION = 1;
/** The object store holding every record, keyed by slot. */
export const PAGE_RECORDS_STORE = 'records';
/** DA-7: the remembered disc (`./discMemory` `rememberDisc`): its handle, name, kind and identity. */
export const DISC_HANDLE_SLOT = 'disc.handle';
/** DA-8: the stored copy's record (`./discCopy` `copyDisc` writes it; `storedCopy` and `./discMemory` `hasStoredCopy` read it). */
export const DISC_COPY_SLOT = 'disc.copy';
/**
 * DX-1: the extraction's record (`./discExtract` `extractDisc` writes it after each file; `storedExtraction` and
 * `extractionState` read it): the disc's identity, the read set's version, the backend, and each file's size, SHA-256
 * and whether it is done. A browser adaptation (FI.R2, FI.R6).
 */
export const DISC_EXTRACT_SLOT = 'disc.extract';
/** Every slot the page's records hold. */
export const PAGE_RECORD_SLOTS: readonly string[] = [DISC_HANDLE_SLOT, DISC_COPY_SLOT, DISC_EXTRACT_SLOT];

/**
 * The page's records: structured values under named slots. `get` reads a slot (undefined when it is empty, or when the
 * store cannot be opened or read -- that failure handed to the report); `put` and `delete` reject with a `StoreError`
 * (`unavailable` with no IndexedDB). A slot outside `PAGE_RECORD_SLOTS` is a programming error: thrown as a `TypeError`.
 */
export interface RecordStore {
  get(slot: string): Promise<unknown>;
  put(slot: string, value: unknown): Promise<void>;
  delete(slot: string): Promise<void>;
}

/**
 * The page's records over the `IDBFactory` that `factory` answers, asked for at each call (reaching the browser's throws
 * in some browsers; none, and the store is `unavailable`). The page's own is `pageRecords()`; a test passes a fake.
 */
export function openPageRecords(factory: () => IDBFactory | null | undefined, report: FailureReport = pageReport): RecordStore {
  const named = (slot: string): string => {
    if (!PAGE_RECORD_SLOTS.includes(slot)) throw new TypeError(`no page record slot "${slot}" (pageStore.ts PAGE_RECORD_SLOTS)`);
    return slot;
  };
  const open = (): Promise<IDBDatabase> => new Promise<IDBDatabase>((resolve, reject) => {
    let idb: IDBFactory | null | undefined;
    let req: IDBOpenDBRequest;
    try {
      idb = factory();
      if (!idb) throw new DOMException('this browser offers no IndexedDB', 'InvalidStateError');
      req = idb.open(PAGE_RECORDS_DB, PAGE_RECORDS_VERSION);
    } catch (e) {
      reject(new StoreError('unavailable', 'open', undefined, e));
      return;
    }
    let settled = false;
    req.onupgradeneeded = () => {
      // LATER 1270 (a browser adaptation): WebKit can fire the upgrade with no database on the request. The open is refused
      // as unavailable (the path a browser with no IndexedDB takes) and the upgrade aborted, so no store-less database opens.
      const db = req.result as IDBDatabase | undefined;
      if (!db) {
        settled = true;
        reject(new StoreError('unavailable', 'open', undefined, new Error('the browser gave the upgrade no database')));
        try { req.transaction?.abort(); } catch { /* already finished */ }
        return;
      }
      if (!db.objectStoreNames.contains(PAGE_RECORDS_STORE)) db.createObjectStore(PAGE_RECORDS_STORE);
    };
    req.onsuccess = () => {
      // Given up (blocked, or LATER 1270's upgrade with no database -- its review F2: then there may be none here): not kept.
      if (settled) { req.result?.close(); return; }
      settled = true;
      resolve(req.result);
    };
    req.onerror = () => { settled = true; reject(storeError('open', undefined, req.error)); };
    req.onblocked = () => {
      settled = true;
      reject(new StoreError('unavailable', 'open', undefined, new Error('another tab holds an older version of the page\'s records')));
    };
  });
  const write = async (slot: string, apply: (objects: IDBObjectStore) => void, operation: 'write' | 'delete'): Promise<void> => {
    const db = await open();
    try {
      await new Promise<void>((resolve, reject) => {
        let tx: IDBTransaction;
        try { tx = db.transaction(PAGE_RECORDS_STORE, 'readwrite'); } catch (e) { reject(storeError(operation, slot, e)); return; }
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(storeError(operation, slot, tx.error ?? new Error('the transaction was aborted')));
        try {
          apply(tx.objectStore(PAGE_RECORDS_STORE));
        } catch (e) {                                           // a value the browser cannot clone: DataCloneError
          reject(storeError(operation, slot, e));
          try { tx.abort(); } catch { /* already finished */ }
        }
      });
    } finally {
      db.close();
    }
  };
  return {
    async get(slot) {
      named(slot);
      try {
        const db = await open();
        try {
          return await new Promise<unknown>((resolve, reject) => {
            const r = db.transaction(PAGE_RECORDS_STORE, 'readonly').objectStore(PAGE_RECORDS_STORE).get(slot);
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
          });
        } finally {
          db.close();
        }
      } catch (e) {
        report(e instanceof StoreError ? e : storeError('get', slot, e));
        return undefined;
      }
    },
    async put(slot, value) {
      named(slot);
      await write(slot, (objects) => { objects.put(value, slot); }, 'write');
    },
    async delete(slot) {
      named(slot);
      await write(slot, (objects) => { objects.delete(slot); }, 'delete');
    },
  };
}

/**
 * **The Forge's edited geometry** (public PR #5; `./forge/geometryStore`, its own database `s2u-forge-geometry`): each edit's
 * mesh file by its hash, kept in this browser, a browser adaptation (FG.R2).
 * **The test room's uploaded texture packs** (GX-27; `./texturePackStore`, its own database `s2u.texturePacks`): the
 * browser's `IDBFactory`, or null where reaching it throws or there is none -- the uploads then say they are
 * unavailable and the served packs work as before. A **browser adaptation** (H135): an artist's packs, never the game's.
 * Also the extraction's fallback store (DX-1, `./discExtractStore`, its own database `s2u.disc.extract`), where the
 * origin private file system cannot be written. And the test room's imported HD texture pack (OT.R92; `./hdTexturePackStore`,
 * its own database `s2u.hdTexturePack`): one pack kept in this browser, a browser adaptation like the uploads. And the
 * console test's record of its last matches (`./xboxRunStore`, its own database `s2u.xboxDiagnostics`), only under `?xboxdiag=1`.
 */
export function pageIndexedDb(): IDBFactory | null {
  try {
    return globalThis.indexedDB ?? null;
  } catch {
    return null;
  }
}

/** The page's records on the browser's IndexedDB (asked for at each call). */
export function pageRecords(): RecordStore {
  return openPageRecords(() => globalThis.indexedDB);
}

/**
 * **The page's origin storage** (disc-access plan DA-8; research 306 §3, §10): the browser's `StorageManager`
 * (`navigator.storage`) -- its origin private file system (`getDirectory()`), where `./discCopy` keeps the disc's copy,
 * its `estimate()` and its `persist()`. Named here, as the page's other storages are; asked for at each call (reaching
 * it throws in some browsers). Null where the browser has none, or none with an origin private file system (an older
 * browser; some private windows): the copy is then refused as unavailable. A **browser adaptation** (DA.R2, DA.R3).
 */
export function pageOriginStorage(): StorageManager | null {
  try {
    const storage = globalThis.navigator?.storage;
    return storage && typeof storage.getDirectory === 'function' ? storage : null;
  } catch {
    return null;
  }
}
