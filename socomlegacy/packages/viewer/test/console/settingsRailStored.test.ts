// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CardSlots } from '@s2u/card';
import type { ValveEntry } from '@s2u/ui';
import { liveOptions, mapBrightnessListRow, CONSOLE_KEYS, VIDEO_RESTORE_ROW, VIDEO_ROW_IDS, VIDEO_SHAPE_WORDS, type LiveOptions } from '../../src/console/adapters/options';
import { cardOptionStore } from '../../src/modern/settings/store';
import type { OptCat } from '../../src/console/state';
import { THEMES } from '../../src/console/render/theme';
import { resolveAutomatic, VIDEO_SCHEMA, videoSettingsKeeperV2, type VideoSettingsV2 } from '../../src/videoSettings';
import { savePreference, setControllerAutoStepUp, setControllerStanceMode, STANCE_MODE_WORDS } from '../../src/startupSettings';
import { PAD_SELECTION_KEY } from '../../src/setupPad';
import { CONTROLLER_LABEL_CHOICES, saveControllerLabels } from '../../src/controllerLabels';
import { MIC_DEVICE_KEY, MIC_ENABLED_KEY } from '../../src/gameMicrophone';
import { NAME_TAGS_DEFAULT_ADAPTATION, NAME_TAGS_LOOKS, NAME_TAGS_WORDS, saveNameTags } from '../../src/nameTags';
import { CLAN_TAGS_CHOICES, CLAN_TAGS_DEFAULT_ADAPTATION, CLAN_TAGS_WORDS, saveClanTags } from '../../src/clanTagOption';
import { CROSSHAIR_COLOUR_WORDS, saveCrosshairColour, saveCrosshairCustom } from '../../src/crosshairColour';
import { RANGE_READOUT_DEFAULT_ADAPTATION, RANGE_READOUT_VALUES, RANGE_READOUT_WORDS, saveRangeReadout } from '../../src/rangeReadout';
import { JOIN_LEAVE_LINE_DEFAULT_ADAPTATION, JOIN_LEAVE_LINE_VALUES, JOIN_LEAVE_LINE_WORDS, saveJoinLeaveLine } from '../../src/joinLeaveLine';
import { ROUND_SCORE_DEFAULT_ADAPTATION, ROUND_SCORE_VALUES, ROUND_SCORE_WORDS, saveRoundScore } from '../../src/roundScore';
import { AMBIENCE_VOLUME_DEFAULT_ADAPTATION, AMBIENCE_VOLUME_VALUES, saveAmbienceVolume } from '../../src/ambienceVolume';
import { PROFANITY_FILTER_DEFAULT_ADAPTATION, PROFANITY_FILTER_VALUES, PROFANITY_FILTER_WORDS, saveProfanityFilter } from '../../src/profanityFilter';
import { DETAILS_CHOICES, DETAILS_WORDS, FROM_OTHERS_WORDS, MY_VOICE_CHOICES, MY_VOICE_WORDS, resetStreamerCache, saveStreamerRow, setStreamerMode, STREAMER_DEFAULTS_ADAPTATION, VOICE_IN_CHOICES } from '../../src/streamerMode';
import { saveSaturation } from '../../src/pictureSaturation';
import { pageShape } from '../../src/shape';
import { pagePicture } from '../../src/picture';
import { setSkipMenu } from '../../src/console/skipMenu';
import { setTouchControlsHidden, TOUCH_CONTROLS_VALUES } from '../../src/touchControlsSetting';
import { mapBrightnessList, saveMapBrightness } from '../../src/mapBrightness';
import { pageSettings } from '../../src/pageStore';

/**
 * LUI-2 (the launcher submenus plan, "Settings migration", the stored-values proof; the owner, LUI.R1 (1): "Please migrate
 * or keep the exisiting settings players have through this refactor"). A browser adaptation, product track.
 *
 * Before the adapter is built, every setting a player can hold today is set to a value that is not its default -- each
 * browser key through the module that owns it, each of the card's valves and tuners on the memory card -- then the new
 * rail is read: every row is under its new tab and reads the value set, so no stored value moved. The set of rows is the
 * same as before the rail (the base's eight tabs, read off agent/next 05f2b92e96). Restore video defaults resets the video
 * settings alone.
 */
const booted: { dispose(): void }[] = [];
beforeEach(() => { localStorage.clear(); resetStreamerCache(); });
afterEach(() => {
  for (const b of booted.splice(0)) b.dispose();
  pagePicture().clear();
  pageShape().clear();
  localStorage.clear();
  resetStreamerCache();
});
const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

const memory = (): CardSlots => {
  const m = new Map<string, string>();
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } };
  return new CardSlots(() => storage as unknown as Storage, () => undefined, { now: () => 5_000 });
};
/** The disc's table for the valves the test reads a default of (as `./adapters/options.test.ts` gives it). */
const TABLE: ValveEntry[] = [
  { name: 'BOBBING_1ST_PERSON', value: 1, type: 'PERSIST' }, { name: 'DISPLAY_MP_TEAM_NAMES', value: 1, type: 'PERSIST' },
  { name: 'VIBRATION_CONTROLLER', value: 1, type: 'PERSIST' }, { name: 'stick_preset', value: 1, type: 'PERSIST' },
  { name: 'ScreenOriginX', value: 100, type: 'PERSIST' },
];

/** Every row id the Settings screen held at the base, by its tab there, with touch, an overlay button, Streamer mode on, a custom crosshair and the Custom preset. */
const BEFORE: Readonly<Record<string, readonly string[]>> = {
  display: [
    'BRIGHTNESS', 'picture-saturation', 'map-brightness-list', 'BOBBING_1ST_PERSON', 'DISPLAY_MP_TEAM_NAMES', 'ScreenOriginX', 'ScreenOriginY',
    'video-preset', 'render-scale', 'video-ceiling', 'dynamic-resolution', 'rendering-at', 'video-frame-cap', 'show-fps',
    'shadows', 'detail-distance', 'video-antialias', 'video-filtering', 'graphics-backend', 'video-power',
    'video-picture', 'video-shape', 'clan-tags', 'name-tags', 'range-readout', 'join-leave-line', 'round-score', 'crosshair-colour', 'crosshair-pick', 'crosshair-custom', 'video-colour-filter',
    'video-restore', 'device-memory', 'device-detected', 'perf-line', 'texture-pack', 'texture-pack-mods',
  ],
  app: ['install-app', 'disc-kept', 'settings-export', 'settings-import', 'skip-menu', 'version'],
  appearance: ['theme-panel', 'drift', 'clock', 'sounds', 'soundVolume', 'uiscale', 'scan'],
  audio: ['MUSIC_VOLUME', 'SOUND_VOLUME', 'DIALOG_VOLUME', 'HEADSET_CONTROLLER', 'STEREO_CONTROLLER', 'ambience-volume'],
  controller: [
    'stance-mode', 'auto-step-up', 'pad-device', 'pad-dead', 'pad-dead-right', 'remap', 'controller-labels', 'overlay-button',
    'SelectedControllerConfig', 'VIBRATION_CONTROLLER', 'AutoAim', 'INVERT_PITCH_CONTROLLER', 'FIREMODESWAP_CONTROLLER',
    'stick_preset', 'STICK_SENSITIVITY', 'STICK_INERTIA', 'STICK_DEADZONE',
  ],
  mobile: ['mobile-layout', 'touch-controls'],
  communication: ['EnableExternalWhispers', 'mic-on', 'mic-device', 'profanity-filter', 'streamer-mode', 'streamer-voice-in', 'streamer-my-voice', 'streamer-chat-in', 'streamer-details'],
  account: ['remember', 'signout'],
};

/** The video settings the keeper holds, each set off Automatic: [the schema key, the row id]. */
const VIDEO_KEYS = ['renderScalePct', 'ceiling', 'frameCap', 'overlay', 'shadows', 'detailDistance', 'antialias', 'filtering', 'graphics', 'power', 'colourFilter'] as const;
const other = <T>(all: readonly T[], not: T): T => all.find((x) => x !== not)!;
const last = <T>(all: readonly T[]): T => all[all.length - 1]!;

/** One fixture: every setting set off its default before the adapter is built. Answers what each row must read. */
function fixture() {
  const slots = memory();
  const store = cardOptionStore(slots);
  // The card's valves and tuners (the original's options, on the memory card).
  const card: [id: string, write: () => boolean, word: string][] = [
    ['VIBRATION_CONTROLLER', () => store.setValve('VIBRATION_CONTROLLER', 0), 'Off'],
    ['AutoAim', () => store.setValve('AutoAim', 0), 'Off'],
    ['INVERT_PITCH_CONTROLLER', () => store.setValve('INVERT_PITCH_CONTROLLER', 1), 'Inverted'],
    ['FIREMODESWAP_CONTROLLER', () => store.setValve('FIREMODESWAP_CONTROLLER', 1), 'Select'],
    ['stick_preset', () => store.setValve('stick_preset', 3), 'Custom'],
    ['STICK_SENSITIVITY', () => store.setTuner('STICK_SENSITIVITY', 0.31), '31%'],
    ['STICK_INERTIA', () => store.setTuner('STICK_INERTIA', 0.47), '47%'],
    ['STICK_DEADZONE', () => store.setTuner('STICK_DEADZONE', 0.23), '23%'],
    ['SelectedControllerConfig', () => store.setControllerLayout!(3), 'Scout'],
    ['MUSIC_VOLUME', () => store.setTuner('MUSIC_VOLUME', 0.3), '30%'],
    ['SOUND_VOLUME', () => store.setTuner('SOUND_VOLUME', 0.32), '32%'],
    ['DIALOG_VOLUME', () => store.setTuner('DIALOG_VOLUME', 0.34), '34%'],
    ['HEADSET_CONTROLLER', () => store.setTuner('HEADSET_CONTROLLER', 0.36), '36%'],
    ['STEREO_CONTROLLER', () => store.setValve('STEREO_CONTROLLER', 0), 'Mono'],
    ['BRIGHTNESS', () => store.setTuner('BRIGHTNESS', 0.8), '80%'],
    ['BOBBING_1ST_PERSON', () => store.setValve('BOBBING_1ST_PERSON', 0), 'Off'],
    ['DISPLAY_MP_TEAM_NAMES', () => store.setValve('DISPLAY_MP_TEAM_NAMES', 0), 'Off'],
    ['EnableExternalWhispers', () => store.setValve('EnableExternalWhispers', 1), 'On'],
    ['ScreenOriginX', () => store.setValve('ScreenOriginX', 120), '120'],
    ['ScreenOriginY', () => store.setValve('ScreenOriginY', 150), '150'],
  ];
  for (const [id, write] of card) expect(write(), id).toBe(true);
  store.flush?.();

  // This browser's keys, each through the module that owns it.
  const labels = CONTROLLER_LABEL_CHOICES[1]!;
  setControllerStanceMode('separate');
  setControllerAutoStepUp(false);
  savePreference(PAD_SELECTION_KEY, '0:Test pad');
  saveControllerLabels(labels.id);
  savePreference(MIC_ENABLED_KEY, 'off');
  savePreference(MIC_DEVICE_KEY, 'mic-2');
  const look = other(NAME_TAGS_LOOKS, NAME_TAGS_DEFAULT_ADAPTATION); saveNameTags(look);
  const tags = other(CLAN_TAGS_CHOICES, CLAN_TAGS_DEFAULT_ADAPTATION); saveClanTags(tags);
  expect(saveCrosshairColour('custom')).toBe(true);
  expect(saveCrosshairCustom('#ff8800')).toBe(true);
  const range = other(RANGE_READOUT_VALUES, RANGE_READOUT_DEFAULT_ADAPTATION); saveRangeReadout(range);
  const joins = other(JOIN_LEAVE_LINE_VALUES, JOIN_LEAVE_LINE_DEFAULT_ADAPTATION); saveJoinLeaveLine(joins);
  const rounds = other(ROUND_SCORE_VALUES, ROUND_SCORE_DEFAULT_ADAPTATION); saveRoundScore(rounds);
  const ambience = other(AMBIENCE_VOLUME_VALUES, AMBIENCE_VOLUME_DEFAULT_ADAPTATION); saveAmbienceVolume(ambience);
  const profanity = other(PROFANITY_FILTER_VALUES, PROFANITY_FILTER_DEFAULT_ADAPTATION); saveProfanityFilter(profanity);
  setStreamerMode(true);
  const voiceIn = last(VOICE_IN_CHOICES), myVoice = last(MY_VOICE_CHOICES), chatIn = VOICE_IN_CHOICES[2]!;
  const details = other(DETAILS_CHOICES, STREAMER_DEFAULTS_ADAPTATION.details);
  saveStreamerRow('voiceIn', voiceIn as never); saveStreamerRow('myVoice', myVoice as never); saveStreamerRow('chatIn', chatIn as never); saveStreamerRow('details', details as never);
  expect(saveSaturation(0.5)).toBe(true);
  pageShape().choose('4:3');
  setSkipMenu(true);
  setTouchControlsHidden(true);
  pageSettings.set(CONSOLE_KEYS.theme, '2');
  pageSettings.set(CONSOLE_KEYS.backdrop, '1');
  pageSettings.set(CONSOLE_KEYS.drift, '0');
  pageSettings.set(CONSOLE_KEYS.clock, '1');
  pageSettings.set(CONSOLE_KEYS.uiscale, '2');
  pageSettings.set(CONSOLE_KEYS.scan, '1');
  pageSettings.set(CONSOLE_KEYS.sounds, '0');
  pageSettings.set(CONSOLE_KEYS.soundVolume, '3');
  const map = mapBrightnessList()[0]!;
  saveMapBrightness(map.archive, 0.8);
  // The video settings (one stored value, the v2 keeper's), each row off Automatic, so the preset reads Custom.
  const auto = resolveAutomatic();
  const schema = (key: string) => VIDEO_SCHEMA.find((r) => r.key === key)!;
  const video: Partial<VideoSettingsV2> = {};
  for (const key of VIDEO_KEYS) {
    const to = key === 'graphics' ? (auto.graphics === 'webgpu' ? 'webgl2' : 'webgpu') : schema(key).values!.find((w) => w.value !== auto[key])!.value;
    (video as Record<string, unknown>)[key] = to;
  }
  const keeper = videoSettingsKeeperV2();
  keeper.set(video);
  keeper.setDynamicResolution(false);

  const words: [tab: string, id: string, word: string][] = [
    ...card.map(([id, , word]): [string, string, string] => [tabOfCard(id), id, word]),
    ['controller', 'stance-mode', STANCE_MODE_WORDS.separate],
    ['controller', 'auto-step-up', 'Off'],
    ['controller', 'pad-device', 'Test pad'],
    ['controller', 'pad-dead', '20%'],
    ['controller', 'pad-dead-right', '30%'],
    ['controller', 'controller-labels', labels.label],
    ['controller', 'overlay-button', 'Button 3'],
    ['video', 'picture-saturation', '0.50'],
    ['video', 'video-shape', VIDEO_SHAPE_WORDS['4:3']],
    ['video', 'dynamic-resolution', 'Off'],
    ['hud', 'name-tags', NAME_TAGS_WORDS[look]],
    ['hud', 'clan-tags', CLAN_TAGS_WORDS[tags]],
    ['hud', 'crosshair-colour', CROSSHAIR_COLOUR_WORDS.custom],
    ['hud', 'range-readout', RANGE_READOUT_WORDS[range]],
    ['hud', 'join-leave-line', JOIN_LEAVE_LINE_WORDS[joins]],
    ['hud', 'round-score', ROUND_SCORE_WORDS[rounds]],
    ['audio', 'ambience-volume', `${ambience}%`],
    ['audio', 'sounds', 'Off'],
    ['audio', 'soundVolume', '30%'],
    ['voice', 'mic-on', 'Off'],
    ['voice', 'mic-device', 'Desk microphone'],
    ['voice', 'profanity-filter', PROFANITY_FILTER_WORDS[profanity]],
    ['voice', 'streamer-mode', 'On'],
    ['voice', 'streamer-voice-in', FROM_OTHERS_WORDS[voiceIn]],
    ['voice', 'streamer-my-voice', MY_VOICE_WORDS[myVoice]],
    ['voice', 'streamer-chat-in', FROM_OTHERS_WORDS[chatIn]],
    ['voice', 'streamer-details', DETAILS_WORDS[details]],
    ['launcher', 'drift', 'Off'],
    ['launcher', 'clock', '12-hour'],
    ['launcher', 'uiscale', '130%'],
    ['launcher', 'scan', 'On'],
    ['launcher', 'skip-menu', 'On'],
    ['mobile', 'touch-controls', TOUCH_CONTROLS_VALUES[1]],
  ];
  // The video rows by index in the schema's values ('Custom' for the preset; the ceiling's words carry the window's sizes).
  const videoIndex: [tab: string, id: string, index: number][] = [
    ...VIDEO_KEYS.map((key): [string, string, number] => [key === 'overlay' ? 'hud' : 'video', VIDEO_ROW_IDS[key], schema(key).values!.findIndex((w) => w.value === (video as Record<string, unknown>)[key])]),
  ];
  return { slots, store, words, videoIndex, map, theme: THEMES[2]!.label };
}

/** The tab each of the card's rows sits in on the rail (the plan's row-to-tab map). */
function tabOfCard(id: string): string {
  if (['MUSIC_VOLUME', 'SOUND_VOLUME', 'DIALOG_VOLUME', 'STEREO_CONTROLLER'].includes(id)) return 'audio';
  if (['HEADSET_CONTROLLER', 'EnableExternalWhispers'].includes(id)) return 'voice';
  if (id === 'DISPLAY_MP_TEAM_NAMES') return 'hud';
  if (['BRIGHTNESS', 'BOBBING_1ST_PERSON', 'ScreenOriginX', 'ScreenOriginY'].includes(id)) return 'video';
  return 'controller';
}

function build(store: ReturnType<typeof cardOptionStore>): LiveOptions {
  let zones: [number, number] = [0.2, 0.3];
  const pad = {
    connected: () => true, deadZones: () => zones, setDeadZone(side: 'left' | 'right', v: number) { zones = side === 'left' ? [v, zones[1]] : [zones[0], v]; },
    resetDeadZones() { zones = [0.05, 0.05]; }, select() {}, read: () => [], setConnected() {},
  };
  const media = { enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'mic-2', label: 'Desk microphone' }] } as unknown as MediaDevices;
  const options = liveOptions(() => {}, {
    store, readDefaults: async () => TABLE, signedIn: () => false, touch: () => true, pad: pad as never, media,
    pads: () => [{ key: '0:Test pad', name: 'Test pad' }],
    overlayButton: { home: 16, read: () => 3, save() {}, name: (b: number) => `Button ${b}` },
    xboxHostLinks: null,
  });
  booted.push(options);
  options.categories();                                  // a first draw: the microphones are asked for (Voice and chat)
  return options;
}

const tabOf = (cats: readonly OptCat[], id: string): string | undefined => cats.find((c) => c.rows.some((r) => r.id === id))?.id;
const wordOf = (options: LiveOptions, id: string): string | undefined => {
  const row = options.categories().flatMap((c) => c.rows).find((r) => r.id === id);
  return row?.values?.[options.value(id)];
};

describe('LUI-2: every stored setting keeps its value through the rail', () => {
  it('keeps the original rail rows and adds the HUD layout controls', async () => {
    const f = fixture();
    const options = build(f.store);
    await flush();
    const after = options.categories().flatMap((c) => c.rows.map((r) => r.id)).sort();
    expect(after).toEqual([...Object.values(BEFORE).flat(), 'hud-font-smoothing', 'hud-scale-enabled', 'hud-scale', 'hud-reset-positions'].sort());
    expect(new Set(after).size).toBe(after.length);   // no row on two tabs
  });

  it('a page with every setting off its default reads each one back, under its new tab', async () => {
    const f = fixture();
    const options = build(f.store);
    await flush();
    const cats = options.categories();
    for (const [tab, id, word] of f.words) {
      expect(tabOf(cats, id), id).toBe(tab);
      expect(wordOf(options, id), id).toBe(word);
      const row = cats.flatMap((c) => c.rows).find((r) => r.id === id)!;
      expect(row.locked, id).toBeUndefined();
      if (row.def !== undefined) expect(options.value(id), `${id} is off its default`).not.toBe(row.def);
    }
    for (const [tab, id, index] of f.videoIndex) {
      expect(tabOf(cats, id), id).toBe(tab);
      expect(index, id).toBeGreaterThanOrEqual(0);
      expect(options.value(id), id).toBe(index);
    }
    expect(tabOf(cats, VIDEO_ROW_IDS.preset)).toBe('video');
    expect(wordOf(options, VIDEO_ROW_IDS.preset)).toBe('Custom');
    // Theme and Background: the Launcher tab's link row says both.
    expect(tabOf(cats, 'theme-panel')).toBe('launcher');
    expect(cats.find((c) => c.id === 'launcher')!.rows.find((r) => r.id === 'theme-panel')!.action).toBe(`${f.theme} · Crossroads`);
    // Brightness per map: its panel, reached from the Video tab.
    expect(tabOf(cats, 'map-brightness-list')).toBe('video');
    const panel = options.panel!('map-brightness')!.rows.find((r) => r.id === mapBrightnessListRow(f.map.archive))!;
    expect(panel.values![options.value(panel.id)]).toBe('80%');
  });

  it('Sharpness keeps PS2 pixels on the Video tab', async () => {
    const f = fixture();
    pagePicture().choose('ps2');
    const options = build(f.store);
    await flush();
    const cats = options.categories();
    expect(tabOf(cats, 'video-picture')).toBe('video');
    expect(wordOf(options, 'video-picture')).toBe('PS2 pixels');
  });

  it('Restore video defaults resets the video settings only: every other row keeps its value', async () => {
    const f = fixture();
    const options = build(f.store);
    await flush();
    const VIDEO_STORE = new Set<string>([...VIDEO_KEYS.map((k) => VIDEO_ROW_IDS[k]), VIDEO_ROW_IDS.preset, 'dynamic-resolution']);
    const every = (): string[] => options.categories().flatMap((c) => c.rows.map((r) => r.id));
    const before = new Map(every().filter((id) => !VIDEO_STORE.has(id)).map((id) => [id, options.value(id)]));
    await options.action!(VIDEO_RESTORE_ROW);
    for (const [id, was] of before) expect(options.value(id), id).toBe(was);
    expect(wordOf(options, VIDEO_ROW_IDS.preset)).toBe(VIDEO_SCHEMA.find((r) => r.key === 'preset')!.values![0]!.word);
    expect(wordOf(options, 'dynamic-resolution')).toBe('On');
    expect(wordOf(options, VIDEO_ROW_IDS.overlay)).toBe('Off');
    for (const [, id, word] of f.words) {
      if (!VIDEO_STORE.has(id)) expect(wordOf(options, id), id).toBe(word);
    }
  });
});
