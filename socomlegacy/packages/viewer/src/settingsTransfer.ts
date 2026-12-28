/**
 * LATER 1795 SETTINGS-IMPORT-EXPORT (the owner, Scotho, 2026-11-29: "add a new feature to import or export settings. All
 * settings from a player account including all graphics settings and all bindings ... this excludes mods, but all
 * launcher and game settings."; product track, a browser adaptation with no original -- it never changes what the game
 * does): Options > System's Export settings and Import settings, over one file.
 *
 * **What a file holds.** `{ format: 's2u-settings', version: 1, exportedAt, categories: { <id>: { browser, memoryCard } } }`
 * -- per broad category, this browser's own keys (each module's key, its value as the module stores it; a JSON-valued key
 * as its object, so the file reads) and the memory card's option valves and system tuners (`./modern/settings/store`
 * `OptionStore`, the original's save file). The player's game settings live on that card: there is no account-side
 * settings store. Only setting values: never the account, the session, the agreement, the player's name, a device's id
 * (the microphone's), the disc, the card's personas, diagnostics, the Forge's editor state, the instruments -- and never
 * a mod (texture and model packs, test-room mods, the HD pack): no category names any of their keys, so an export cannot
 * hold one and an import ignores one.
 *
 * **How an import writes.** Only the checked categories the file holds; within them, only the keys a category owns
 * (any other is ignored and listed). Each value goes through its setting's own rule before it is written: a browser key's
 * module's parser or its value list (a value the module would not read as written is refused and listed; a slider's
 * number is clamped as its reader clamps); a card valve against its control's values and the store's own setter
 * (`setValve`, `setStickPreset`, `setControllerLayout`), a tuner into the tuner range by `setTuner`. The stick preset is
 * written before the tuners, so the file's tuners stand. Nothing is written before the player's Apply.
 */
import type { Settings } from '@s2u/card';
import { TUNER_RANGE, VIDEO_PICTURES } from '@s2u/ui';
import { CONTROLS, type Control } from './modern/settings/model';
import type { OptionStore } from './modern/settings/store';
import { CONTROLLER_LAYOUTS } from './controllerSettings';
import { CONTROLLER_LABEL_CHOICES, CONTROLLER_LABELS_KEY } from './controllerLabels';
import { COD_MODERN_CHOSEN_KEY } from './controllerModern';
import { OVERLAY_BUTTON_KEY, OVERLAY_MAX_BUTTON } from './overlayButtonSetting';
import { PAD_SELECTION_KEY } from './setupPad';
import { AUTO_STEP_UP_KEY, parseController, parseStanceSplit, SETUP_KEY, STANCE_MODE_KEY, STANCE_SPLIT_KEY, VIEWER_LOOK_KEY } from './startupSettings';
import { combinedFeatureRecord, FEATURE_BINDS_KEY, FEATURE_BINDS_VERSION, PAD_BINDS_VERSION, PAD_EXTRAS_PREFIX, PAD_EXTRAS_VERSION, padBindsRecord, parsePadBinds, parsePadExtras, splitFeatureRecord, START_MENU_BINDS_KEY } from './padExtras';
import { decodeLayout, MOBILE_LAYOUT_KEY } from './mobileLayout';
import { TOUCH_CONTROLS_KEY } from './touchControlsSetting';
import { MIC_ENABLED_KEY } from './gameMicrophone';
import { PROFANITY_FILTER_KEY } from './profanityFilter';
import { CHAT_IN_CHOICES, DETAILS_CHOICES, MY_VOICE_CHOICES, STREAMER_KEYS, VOICE_IN_CHOICES } from './streamerMode';
import { readVideoSettingsV2, VIDEO_SETTINGS_KEY, VIDEO_SETTINGS_KEY_V2 } from './videoSettings';
import { PICTURE_KEY } from './picture';
import { SHAPE_KEY, VIDEO_SHAPES } from './shape';
import { clampDetailDistance, DETAIL_DISTANCE_KEY } from './detailDistance';
import { NAME_TAGS_KEY, NAME_TAGS_LOOKS } from './nameTags';
import { CLAN_TAGS_CHOICES, CLAN_TAGS_KEY } from './clanTagOption';
import { RANGE_READOUT_KEY, RANGE_READOUT_VALUES } from './rangeReadout';
import { JOIN_LEAVE_LINE_KEY, JOIN_LEAVE_LINE_VALUES } from './joinLeaveLine';
import { ROUND_SCORE_KEY, ROUND_SCORE_VALUES } from './roundScore';
import { HUD_PREFERENCES_KEY, parseHudPreferences } from './hudPreferences';
import { CROSSHAIR_COLOUR_KEY, CROSSHAIR_COLOUR_VALUES, CROSSHAIR_CUSTOM_KEY, parseCrosshairHex } from './crosshairColour';
import { AMBIENCE_VOLUME_KEY, AMBIENCE_VOLUME_VALUES } from './ambienceVolume';
import { GRAPHICS_BACKEND_KEY } from './graphicsBackend';
import { LIGHTWEIGHT_MATCH_KEY } from './lightweightMatchOptIn';
import { FPS_SHOWN_KEY } from './matchFps';
import { GLOW_SCALE_KEY } from './glowScale';
import { MAP_BRIGHTNESS_KEY, MAP_BRIGHTNESS_PERCENTS_ADAPTATION } from './mapBrightness';
import { PICTURE_SATURATION_KEY, parseSaturation, saturationLabel } from './pictureSaturation';
import { SKIP_MENU_KEY } from './console/skipMenu';
import { THEMES } from './console/render/theme';

export const SETTINGS_FILE_FORMAT = 's2u-settings';
export const SETTINGS_FILE_VERSION = 1;
/** The file's name on download (a browser adaptation): the date only, nothing of the player. */
export const settingsFileName = (now: Date = new Date()): string => `socom2-legacy-settings-${now.toISOString().slice(0, 10)}.json`;

export type TransferCategoryId = 'display' | 'audio' | 'controls' | 'communication' | 'voice' | 'loadouts' | 'appearance' | 'system';

/**
 * The panel's checkboxes, in this order, every one checked by default. The words are proposals for the owner's review.
 * LUI-4 (LUI.R6; a browser adaptation): the labels follow the Settings rail's tabs (Video and HUD, Controller, Voice & chat,
 * Launcher); the ids are the version 1 file's and never change, so a version 1 file keeps importing and an older launcher
 * reads a new one.
 */
export const TRANSFER_CATEGORIES: readonly { id: TransferCategoryId; label: string; about: string }[] = [
  { id: 'display', label: 'Video and HUD', about: 'Every video setting: the preset and its rows, the picture, the shape, detail distance, each map’s brightness, the saturation, name and clan tags, the readouts and HUD layout; the card’s brightness and screen position.' },
  { id: 'audio', label: 'Audio', about: 'The card’s music, sound, dialog and headset volumes and its sound mode; this browser’s ambience volume.' },
  { id: 'controls', label: 'Controller and bindings', about: 'Every controller’s button mapping and extra binds, its dead zone, the stance mode, the overlay button, controller labels, mouse look and the touch layout; the card’s layout, aim assist, invert, stick preset and its sliders.' },
  { id: 'communication', label: 'Voice & chat', about: 'The card’s external whispers; the microphone on or off (not which device); Streamer mode and its rows; the chat’s profanity filter.' },
  // the owner's fold (relayed by the main controller through seat-merge, 2026-11-29): each its own checkbox
  { id: 'voice', label: 'Voice modulation', about: 'The START menu’s VOICE MODULATION on or off (the card’s VoiceMask).' },
  { id: 'loadouts', label: 'Armory loadouts', about: 'The loadouts this browser saved in the test room’s ARMORY, one per map and side: the character and its five items. Not the lobby’s loadouts, which your account keeps.' },
  { id: 'appearance', label: 'Launcher', about: 'The launcher’s theme, background, clock, sounds, interface size and scanlines.' },
  { id: 'system', label: 'System', about: 'The launcher’s own: skip the title menu.' },
];
/** What the panel says is never in a file. */
export const TRANSFER_EXCLUDED_WORDS = 'Mods are not included: texture packs, model packs and test-room mods stay as they are. Nor is your account, your sign-in or your downloaded game files.';

export interface CategoryData {
  browser?: Record<string, unknown>;
  memoryCard?: { valves?: Record<string, number>; tuners?: Record<string, number> };
}
export interface SettingsFile {
  format: typeof SETTINGS_FILE_FORMAT;
  version: typeof SETTINGS_FILE_VERSION;
  exportedAt: string;
  categories: Partial<Record<TransferCategoryId, CategoryData>>;
}

export interface TransferDeps {
  /** `remove` takes a fresh START key back out when an import's feature record is refused (C98-7); a double may omit it. */
  settings: Pick<Settings, 'get' | 'set'> & Partial<Pick<Settings, 'remove'>>;
  /** Every key this browser holds (`./pageStore` `pageSettingKeys`): the pad profiles are per pad, found only so. */
  keys(): readonly string[];
  /** The memory card's options; absent or unusable, its part is not exported and refused on import. */
  card?: OptionStore | null;
}

/** A browser key: its value as written, or null where its setting would not take it. */
interface BrowserEntry { match(key: string): boolean; fixed?: string; json?: boolean; accept(raw: string): string | null }

const oneOf = (values: readonly (string | number)[]) => (raw: string): string | null => (values.map(String).includes(raw) ? raw : null);
const indexBelow = (n: number) => (raw: string): string | null => (/^\d+$/.test(raw) && Number(raw) < n ? raw : null);
const OFF_ON_INDEX = indexBelow(2);
const key = (k: string, accept: BrowserEntry['accept'], json = false): BrowserEntry => ({ match: (x) => x === k, fixed: k, json, accept });
const jsonObject = (raw: string): Record<string, unknown> | null => {
  try { const v: unknown = JSON.parse(raw); return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null; } catch { return null; }
};

/** `./startupSettings` `parseController`'s own test of a stored profile (anything failing it reads as the defaults). */
const button = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= -1 && (v as number) <= 31;
function controllerProfileValid(c: Record<string, unknown>): boolean {
  const b = c.bindings;
  if (c.version !== 1 || !Array.isArray(b) || b.length !== 16 || !b.every(button)) return false;
  const bound = b.filter((v) => v !== -1);
  return new Set(bound).size === bound.length && typeof c.deadZone === 'number' && Number.isFinite(c.deadZone) && c.deadZone >= 0 && c.deadZone <= 0.4
    && button(c.crouch) && (c.prone === undefined || button(c.prone));
}

const PAD_PROFILE_PREFIX = `${SETUP_KEY}.pad.[`;
const PAD_EXTRAS_PROFILE_PREFIX = `${PAD_EXTRAS_PREFIX}[`;
/**
 * `./armory` `parseProfile`'s own reading of a saved loadout, mirrored (the armory screen's module is not the launcher's
 * to load; `settingsTransfer.test.ts` holds the two to the same answers): the record as the screen reads it, or null.
 */
export function armoryRecord(raw: string): string | null {
  const p = jsonObject(raw);
  if (!p || !Number.isInteger(p.charSet) || !Array.isArray(p.items) || p.items.length !== 5 || !p.items.every((i) => Number.isInteger(i))) return null;
  return JSON.stringify({ charSet: p.charSet, items: p.items, valid: p.valid === true });
}
/** A saved loadout's key (`./armory` `profileKey`: the map's stem upper-cased -- a Forge or custom map's may hold a dash -- and the side). */
const ARMORY_KEY = /^s2u\.armory\.v1\.[A-Z0-9_-]{1,32}\.(seal|terrorist)$/;

/** Each category's browser keys (every one a `./pageStore` `PAGE_SETTING_KEYS` key, or a pad profile's). */
const BROWSER: Readonly<Record<TransferCategoryId, readonly BrowserEntry[]>> = {
  display: [
    // VS-1's keeper re-reads every row at each read; a file's object is taken when the keeper reads its preset from it.
    key(VIDEO_SETTINGS_KEY_V2, (raw) => {
      const o = jsonObject(raw);
      return o && typeof o.preset === 'string' && readVideoSettingsV2((k) => (k === VIDEO_SETTINGS_KEY_V2 ? raw : null)).preset === o.preset ? raw : null;
    }, true),
    // review F3: the v1 value (render scale, shadows), which the keeper migrates while no v2 value is stored
    key(VIDEO_SETTINGS_KEY, (raw) => (jsonObject(raw) ? raw : null), true),
    key(PICTURE_KEY, oneOf(VIDEO_PICTURES)),
    key(VIEWER_LOOK_KEY, oneOf(['ps2', 'modern'])),
    key(SHAPE_KEY, oneOf(VIDEO_SHAPES)),
    key(DETAIL_DISTANCE_KEY, (raw) => (raw.trim() !== '' && Number.isFinite(Number(raw)) ? String(clampDetailDistance(Number(raw))) : null)),
    key(NAME_TAGS_KEY, oneOf(NAME_TAGS_LOOKS)),
    key(CLAN_TAGS_KEY, oneOf(CLAN_TAGS_CHOICES)),
    key(RANGE_READOUT_KEY, oneOf(RANGE_READOUT_VALUES)),
    key(JOIN_LEAVE_LINE_KEY, oneOf(JOIN_LEAVE_LINE_VALUES)),
    key(ROUND_SCORE_KEY, oneOf(ROUND_SCORE_VALUES)),
    key(HUD_PREFERENCES_KEY, (raw) => {
      const prefs = parseHudPreferences(raw);
      return prefs ? JSON.stringify(prefs) : null;
    }, true),
    key(CROSSHAIR_COLOUR_KEY, oneOf(CROSSHAIR_COLOUR_VALUES)),
    key(CROSSHAIR_CUSTOM_KEY, (raw) => parseCrosshairHex(raw)),   // CROSSHAIR-COLOUR: the player's own hex code, kept as the reader keeps it (`#rrggbb`)
    key(FPS_SHOWN_KEY, oneOf(['0', '1'])),
    key(GRAPHICS_BACKEND_KEY, oneOf(['auto', 'webgl2', 'xbox', 'webgpu'])),
    key(LIGHTWEIGHT_MATCH_KEY, oneOf(['0', '1'])),
    key(GLOW_SCALE_KEY, oneOf(['auto', 'full', 'half'])),
    // LATER 1666's per-map brightness (`./mapBrightness`, `{ <archive or version>: <percent> }`): each map's percent where the reader
    // takes it (one of its steps), the rest dropped as the reader drops them
    key(MAP_BRIGHTNESS_KEY, (raw) => {
      const o = jsonObject(raw);
      if (!o) return null;
      const kept = Object.fromEntries(Object.entries(o).filter(([, p]) => typeof p === 'number' && MAP_BRIGHTNESS_PERCENTS_ADAPTATION.includes(p)));
      return JSON.stringify(kept);
    }, true),
    // LATER 1899's Saturation (`./pictureSaturation`): a number, clamped and snapped as the reader reads it (as the detail
    // distance's is); anything that is not a number refused
    key(PICTURE_SATURATION_KEY, (raw) => (raw.trim() !== '' && Number.isFinite(Number(raw)) ? saturationLabel(parseSaturation(raw)) : null)),
  ],
  audio: [
    key(AMBIENCE_VOLUME_KEY, oneOf(AMBIENCE_VOLUME_VALUES)),
    // the test room's page volume and mute (`./ui`): a 0..1 number, '1' / '0'
    key('s2u.viewer.volume', (raw) => (raw.trim() !== '' && Number.isFinite(Number(raw)) ? String(Math.min(1, Math.max(0, Number(raw)))) : null)),
    key('s2u.viewer.muted', oneOf(['0', '1'])),
  ],
  controls: [
    key(PAD_SELECTION_KEY, (raw) => (raw.length > 0 && raw.length <= 512 ? raw : null)),
    key(STANCE_MODE_KEY, oneOf(['pop', 'separate'])),
    key(AUTO_STEP_UP_KEY, oneOf(["on", "off"])),                // AUTO-STEP-UP-SETTING: both stored (fold F3); absent reads On
    // OT.R177's crouch / prone split: only as the reader takes it (`parseStanceSplit`: the bounds, the 5% grid)
    key(STANCE_SPLIT_KEY, (raw) => { const v = parseStanceSplit(raw); return v === null ? null : String(v); }),
    key(OVERLAY_BUTTON_KEY, (raw) => (/^\d+$/.test(raw) && Number(raw) <= OVERLAY_MAX_BUTTON ? raw : null)),
    key(CONTROLLER_LABELS_KEY, oneOf(CONTROLLER_LABEL_CHOICES.map((c) => c.id))),
    key(COD_MODERN_CHOSEN_KEY, oneOf(['0', '1'])),
    key('s2u.viewer.mouseLook', (raw) => (jsonObject(raw) ? raw : null), true),
    key(MOBILE_LAYOUT_KEY, (raw) => (jsonObject(raw)?.version === 1 ? JSON.stringify(decodeLayout(raw)) : null), true),
    key(TOUCH_CONTROLS_KEY, oneOf(['auto', 'off'])),
    // Every pad profile's mapping, dead zone and stance binds (`./controllerInput`, `s2u.startup.v1.pad.<id JSON>`): taken
    // only where `parseController` takes it as a profile (else it reads the defaults), and written as it reads it -- its
    // menu bindings repaired (review F4).
    { match: (k) => k.startsWith(PAD_PROFILE_PREFIX), json: true, accept: (raw) => {
      const o = jsonObject(raw);
      return o && controllerProfileValid(o) ? JSON.stringify(parseController(raw)) : null;
    } },
    // Each profile's extra binds (`./padExtras`): its version, and its entries as the reader keeps them (the reader
    // re-validates each at its load against that pad's overlay button and held binds).
    // BIND-COLUMN (review fold N1): version 2, Button mapping's two slots a row, written as the reader reads it; a version 1
    // record (h59U9CLb's) as before -- the reader migrates it at its first read.
    { match: (k) => k.startsWith(PAD_EXTRAS_PROFILE_PREFIX), json: true, accept: (raw) => {
      if (jsonObject(raw)?.version === PAD_BINDS_VERSION) return padBindsRecord(parsePadBinds(raw, () => []).binds);
      if (jsonObject(raw)?.version !== PAD_EXTRAS_VERSION) return null;
      const { extras } = parsePadExtras(raw, { overlayButton: -1, heldBinds: [] });
      return JSON.stringify({ version: PAD_EXTRAS_VERSION, doubles: extras.doubles, combos: extras.combos });
    } },
    // BIND-COLUMN (N1): one v1 feature record in the file. splitFeatureRecord validates its rows before writing.
    key(FEATURE_BINDS_KEY, (raw) => (jsonObject(raw)?.version === FEATURE_BINDS_VERSION ? raw : null), true),
  ],
  communication: [
    key(MIC_ENABLED_KEY, oneOf(['on', 'off'])),
    key(STREAMER_KEYS.on, oneOf(['on', 'off'])),
    key(STREAMER_KEYS.voiceIn, oneOf(VOICE_IN_CHOICES)),
    key(STREAMER_KEYS.myVoice, oneOf(MY_VOICE_CHOICES)),
    key(STREAMER_KEYS.chatIn, oneOf(CHAT_IN_CHOICES)),
    key(STREAMER_KEYS.details, oneOf(DETAILS_CHOICES)),
    key(STREAMER_KEYS.saved, (raw) => (jsonObject(raw) ? raw : null), true),
    // LATER 1987: the chat's profanity filter (`./profanityFilter`), carried as stored -- 'off', 'slurs', or 'on' (the
    // whole list, its stored word since before 2026-12-02); anything else the reader reads as the default, so refused
    key(PROFANITY_FILTER_KEY, oneOf(['off', 'slurs', 'on'])),
  ],
  // `./console/adapters/options` `CONSOLE_KEYS`: each row's index into its values (as its `own` rows store them)
  appearance: [
    key('s2u.console.v1.theme', indexBelow(THEMES.length)),
    key('s2u.console.v1.backdrop', indexBelow(2)),
    key('s2u.console.v1.clock', indexBelow(2)),
    key('s2u.console.v1.drift', OFF_ON_INDEX),
    key('s2u.console.v1.sounds', OFF_ON_INDEX),
    key('s2u.console.v1.soundVolume', indexBelow(11)),
    key('s2u.console.v1.uiscale', indexBelow(3)),
    key('s2u.console.v1.scan', OFF_ON_INDEX),
  ],
  voice: [],
  // `./armory` `profileKey`: one record per map and side (`s2u.armory.v1.<MAP>.<side>`), taken where its reader
  // (`parseProfile`) takes it and written as it reads it; the screen re-checks each item against the map's arsenal.
  loadouts: [
    { match: (k) => ARMORY_KEY.test(k), json: true, accept: armoryRecord },
  ],
  system: [key(SKIP_MENU_KEY, oneOf(['0', '1']))],
};

/** Each category's card controls, by the schema's groups (`@s2u/ui` `OptionsGroupId`); SCREEN ADJUST ('console') under Display. */
const CARD_GROUPS: Readonly<Record<TransferCategoryId, readonly Control['group'][]>> = {
  display: ['display', 'console'], audio: ['audio'], controls: ['controls'], communication: ['communication'], voice: [], loadouts: [], appearance: [], system: [],
};
/** The Controller layout (CONTROLLER PRESETS' valve), written by the store's own layout setter; never COD Modern (V20.R4). */
const LAYOUT_VALVE = 'SelectedControllerConfig';
const VOICE_MASK_VALVE = 'VoiceMask';
const LAYOUT_VALUES: readonly number[] = CONTROLLER_LAYOUTS.map((l) => l.value).filter((v) => v !== 5);

interface CardEntry { name: string; tuner: boolean; ok(v: number): boolean }
function cardEntries(id: TransferCategoryId): CardEntry[] {
  const out: CardEntry[] = [];
  for (const c of CONTROLS) {
    if (!CARD_GROUPS[id].includes(c.group) || c.kind === 'readonly') continue;
    if (c.kind === 'slider') out.push({ name: c.tuner, tuner: true, ok: (v) => v >= TUNER_RANGE[0] && v <= TUNER_RANGE[1] });
    else if (c.kind === 'switch') out.push({ name: c.valve, tuner: false, ok: (v) => v === 0 || v === 1 });
    else if (c.kind === 'choice') { const vals = c.options.map((o) => o.value); out.push({ name: c.valve, tuner: false, ok: (v) => vals.includes(v) }); }
    else { const { min, max, step } = c; out.push({ name: c.valve, tuner: false, ok: (v) => Number.isInteger(v) && v >= min && v <= max && (v - min) % step === 0 }); }
  }
  if (id === 'controls') out.push({ name: LAYOUT_VALVE, tuner: false, ok: (v) => LAYOUT_VALUES.includes(v) });
  // VOICE MODULATION is the START menu's, not an OPTIONS page's (`@s2u/ui` optionsSchema): its valve by name, 0 or 1
  // (`./startMenu` `storeVoiceModulation` reads it back as `VoiceMask != 0`).
  if (id === 'voice') out.push({ name: VOICE_MASK_VALVE, tuner: false, ok: (v) => v === 0 || v === 1 });
  return out;
}

/** The file of the checked categories, read now. A category with nothing stored is still named (empty). */
export function exportSettings(deps: TransferDeps, chosen: readonly TransferCategoryId[], now: Date = new Date()): SettingsFile {
  const stored = deps.keys();
  const card = deps.card && deps.card.usable() ? deps.card : null;
  const categories: SettingsFile['categories'] = {};
  for (const { id } of TRANSFER_CATEGORIES) {
    if (!chosen.includes(id)) continue;
    const data: CategoryData = {};
    const browser: Record<string, unknown> = {};
    for (const e of BROWSER[id]) {
      const keys = e.fixed !== undefined ? [e.fixed] : stored.filter((k) => e.match(k)).sort();
      for (const k of keys) {
        const value = deps.settings.get(k);
        const raw = k === FEATURE_BINDS_KEY ? combinedFeatureRecord(value, deps.settings.get(START_MENU_BINDS_KEY)) : value;
        if (raw === null) continue;
        if (!e.json) { browser[k] = raw; continue; }
        if (k === HUD_PREFERENCES_KEY) {
          const prefs = parseHudPreferences(raw);
          if (prefs) browser[k] = prefs;
          continue;
        }
        try { browser[k] = JSON.parse(raw); } catch { /* a damaged value is not a setting: left out */ }
      }
    }
    if (Object.keys(browser).length) data.browser = browser;
    if (card) {
      const valves: Record<string, number> = {};
      const tuners: Record<string, number> = {};
      for (const e of cardEntries(id)) {
        const v = e.tuner ? card.tuner(e.name) : card.valve(e.name);
        if (v !== undefined) (e.tuner ? tuners : valves)[e.name] = v;
      }
      if (Object.keys(valves).length || Object.keys(tuners).length) data.memoryCard = { ...(Object.keys(valves).length ? { valves } : {}), ...(Object.keys(tuners).length ? { tuners } : {}) };
    }
    categories[id] = data;
  }
  return { format: SETTINGS_FILE_FORMAT, version: SETTINGS_FILE_VERSION, exportedAt: now.toISOString(), categories };
}

/** The file's text: indented JSON, to be read by a person too. */
export const settingsFileText = (file: SettingsFile): string => `${JSON.stringify(file, null, 2)}\n`;

export type ReadFile =
  | { ok: true; file: SettingsFile; categories: TransferCategoryId[]; unknownCategories: string[] }
  | { ok: false; error: string };

/** A chosen file read: ours and of this version, its categories (the panel offers only these); else why not. */
export function readSettingsFile(text: string): ReadFile {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return { ok: false, error: 'This is not a settings file: it could not be read as JSON.' }; }
  const o = v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
  if (!o || o.format !== SETTINGS_FILE_FORMAT) return { ok: false, error: 'This is not a SOCOM II Legacy settings file.' };
  if (o.version !== SETTINGS_FILE_VERSION) return { ok: false, error: `This settings file is version ${String(o.version)}; this launcher reads version ${SETTINGS_FILE_VERSION}. Update the launcher, or export the file again.` };
  const cats = o.categories;
  if (cats === null || typeof cats !== 'object' || Array.isArray(cats)) return { ok: false, error: 'This settings file holds no settings.' };
  const ids = TRANSFER_CATEGORIES.map((c) => c.id);
  const categories = ids.filter((id) => Object.prototype.hasOwnProperty.call(cats, id));
  const unknownCategories = Object.keys(cats).filter((k) => !(ids as readonly string[]).includes(k));
  if (categories.length === 0) return { ok: false, error: 'This settings file holds no settings.' };
  const file: SettingsFile = { format: SETTINGS_FILE_FORMAT, version: SETTINGS_FILE_VERSION, exportedAt: typeof o.exportedAt === 'string' ? o.exportedAt : '', categories: {} };
  for (const id of categories) {
    const c = (cats as Record<string, unknown>)[id];
    file.categories[id] = c !== null && typeof c === 'object' && !Array.isArray(c) ? c as CategoryData : {};
  }
  return { ok: true, file, categories, unknownCategories };
}

export interface ImportReport {
  /** How many values were written. */
  applied: number;
  /** The keys and card names whose values their setting would not take (or the card could not be written). */
  refused: string[];
  /** The keys and card names no checked category owns (a mod's among them): never written. */
  ignored: string[];
  /** The browser keys written, for the page to tell this tab's readers of each (review F1: their kept state). */
  written: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The checked categories of a read file written, each value through its setting's rule; the report says what was not. */
export function importSettings(deps: TransferDeps, file: SettingsFile, chosen: readonly TransferCategoryId[]): ImportReport {
  const report: ImportReport = { applied: 0, refused: [], ignored: [], written: [] };
  const write = (key: string, record: string): boolean => {
    if (!deps.settings.set(key, record).ok) { report.refused.push(key); return false; }
    report.applied++;
    report.written.push(key);
    return true;
  };
  const restore = (key: string, was: string | null): boolean => {
    if (was !== null) return deps.settings.set(key, was).ok;
    return !!deps.settings.remove && deps.settings.remove(key).ok;
  };
  for (const { id } of TRANSFER_CATEGORIES) {
    const data = file.categories[id];
    if (!chosen.includes(id) || !isRecord(data)) continue;
    // the card first: a layout chosen ends COD Modern (V20.R4), which the browser's own key then sets back as the file holds it
    importCard(deps, id, data.memoryCard, report);
    if (isRecord(data.browser)) {
      for (const [k, value] of Object.entries(data.browser)) {
        const e = BROWSER[id].find((x) => x.match(k));
        if (!e) { report.ignored.push(k); continue; }
        const raw = e.json ? (isRecord(value) ? JSON.stringify(value) : null) : (typeof value === 'string' ? value : null);
        const accepted = raw === null ? null : e.accept(raw);
        if (accepted === null) { report.refused.push(k); continue; }
        if (k === FEATURE_BINDS_KEY) {
          const { features, menu } = splitFeatureRecord(accepted);
          // An older file may arrive before the first pad read. Secure any inline choice before replacing its source.
          let override = menu;
          if (override === null && deps.settings.get(START_MENU_BINDS_KEY) === null) {
            const previous = deps.settings.get(k);
            if (previous !== null) override = splitFeatureRecord(previous).menu;
          }
          const kept = deps.settings.get(START_MENU_BINDS_KEY);
          if (override !== null && !write(START_MENU_BINDS_KEY, override)) continue;
          // C98-7 (GUARDED, stored data): a refused feature record takes START back to what it held, so no reader meets
          // a mixed set; a restore the store also refuses leaves START reported as written.
          if (!write(k, features) && override !== null && restore(START_MENU_BINDS_KEY, kept)) {
            report.applied--;
            report.written.splice(report.written.lastIndexOf(START_MENU_BINDS_KEY), 1);
          }
        } else write(k, accepted);
      }
    }
  }
  return report;
}

function importCard(deps: TransferDeps, id: TransferCategoryId, part: unknown, report: ImportReport): void {
  if (!isRecord(part)) return;
  const entries = cardEntries(id);
  const items: { name: string; tuner: boolean; value: unknown }[] = [];
  for (const [kind, tuner] of [['valves', false], ['tuners', true]] as const) {
    const m = part[kind];
    if (isRecord(m)) for (const [name, value] of Object.entries(m)) items.push({ name, tuner, value });
  }
  // the stick preset before the tuners: a preset chosen writes its three sliders (OT.R72), which the file's then replace
  items.sort((a, b) => Number(b.name === 'stick_preset') - Number(a.name === 'stick_preset') || Number(a.tuner) - Number(b.tuner));
  const card = deps.card && deps.card.usable() ? deps.card : null;
  for (const it of items) {
    const e = entries.find((x) => x.name === it.name && x.tuner === it.tuner);
    if (!e) { report.ignored.push(it.name); continue; }
    if (!card || typeof it.value !== 'number' || !Number.isFinite(it.value) || !e.ok(it.value)) { report.refused.push(it.name); continue; }
    const v = it.value;
    const done = e.tuner ? card.setTuner(e.name, Math.fround(v))
      : e.name === 'stick_preset' && card.setStickPreset ? card.setStickPreset(v)
        : e.name === LAYOUT_VALVE ? !!card.setControllerLayout?.(v)
          : card.setValve(e.name, v);
    if (done) report.applied++;
    else report.refused.push(e.name);
  }
}
