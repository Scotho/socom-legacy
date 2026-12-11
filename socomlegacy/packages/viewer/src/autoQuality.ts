import { pageVersion } from './console/pageVersion';
import { pageDeviceClass, pageRendererProbe, XBOX_GRAPHICS_ADAPTATION, type DeviceClass } from './deviceClass';
import { ADAPTIVE_V2_ADAPTATION, type AdaptiveOptions, type RatioSnapshot } from './matchViewport';
import type { VideoPicture } from './picture';
import { readPreference, savePreference } from './startupSettings';
import { PRESET_VALUES, type Preset, type Rows } from './videoSettings';

/**
 * VS-7 (the video settings plan, product track, VS.R1 and VS.R7; the spec
 * `docs/specs/2026-11-07-video-settings-design.md` §4.4 items 2, 3 and 5): what Automatic draws -- the device class's
 * start (`./deviceClass`), moved once by the first match's probe, saved. **A browser adaptation, every value and table
 * here**: the console drew one 640 x 448 frame at a fixed rate, so no original value stands behind a start, a probe's
 * length or its two edges; none changes what the game does (the rows change the cost of the same picture, the spec §7).
 *
 * The Xbox class's refusals (§4.4 item 5): the lobby prepare stays off (`./lobbyPrepare`); **the HD packs' refusal
 * ("not on Xbox: the browser's 1 GB") is owed to the lane merge after #729**, whose `hdTexturePack*.ts` are not in this tree.
 */

/** The presets in their order, for the probe's one step down or up. */
const LADDER = ['performance', 'balanced', 'quality'] as const;
type Named = typeof LADDER[number];

/**
 * Each class's start (the spec §4.4 item 2; a browser adaptation). Getters, so the table reads `./videoSettings`'
 * presets when asked (the two modules import each other) and no caller can change a preset through it.
 */
export const CLASS_START_ADAPTATION: Readonly<Record<DeviceClass, Readonly<Rows>>> = Object.freeze({
  /**
   * The Xbox preset's set: WebGL2, no edge smoothing, 720p at 75 %, no shadows (CPS's 1.9 ms lever), at most 30 drawn.
   * F2 (the S1/S2 review, gmxbox1c): its backend is `./deviceClass` `XBOX_GRAPHICS_ADAPTATION`, the one `classGraphics` gives.
   * WM-5a (the weekend mega sprint, 2026-11-14; the owner's word in seat redotcom-8f: "move forward on the defaults that
   * allowed xboxes to join today (ps2 mode and 30fps i think)"): the 30 cap, beside the PS2 picture's start
   * (`CLASS_PICTURE_ADAPTATION`) -- on the second developer's physical report from his console (stable at 30 fps in PS2
   * mode with the 30 cap, with bots and people), not a measurement of ours.
   */
  get xbox(): Rows { return { ...PRESET_VALUES.performance, graphics: XBOX_GRAPHICS_ADAPTATION, antialias: false, ceiling: 720, renderScalePct: 75, shadows: 'off', frameCap: 30 }; },
  get software(): Rows { return { ...PRESET_VALUES.performance, shadows: 'off', ceiling: 720 }; },
  /**
   * Balanced: at most ratio 1, as a Balanced touch browser draws today (Quality's 1.5 touch cap is one step up). WM-5a: no
   * shadows (the Xbox row's lever); the PS2 picture and the 30 cap are NOT a phone's start -- on a capable phone a visible
   * downgrade, and nothing measures the weak ones yet.
   */
  get touch(): Rows { return { ...PRESET_VALUES.balanced, shadows: 'off' }; },
  get lowMemory(): Rows { return { ...PRESET_VALUES.performance }; },
  get standard(): Rows { return { ...PRESET_VALUES.balanced }; },
  get high(): Rows { return { ...PRESET_VALUES.quality }; },
});

/**
 * WM-5a (a browser adaptation, no original; the owner's word and the evidence at the Xbox row above): the picture each
 * class starts in where none is saved and Lite lays none (`./picture` `pictureDefault`) -- laid under the saved choice, never
 * written over it, and no row of the video settings (the picture is VIDEO MODE's own key, `./picture` `PICTURE_KEY`).
 */
export const CLASS_PICTURE_ADAPTATION: Readonly<Record<DeviceClass, VideoPicture>> = Object.freeze({
  xbox: 'ps2', software: 'modern', touch: 'modern', lowMemory: 'modern', standard: 'modern', high: 'modern',
});

/** The dynamic scale's floor under Automatic, a share of the cap, per class (a browser adaptation; one table for VS-9's cells). */
export const AUTO_FLOOR_SHARE_ADAPTATION: Readonly<Record<DeviceClass, number>> = Object.freeze({
  xbox: 0.5, software: 0.5, touch: 0.5, lowMemory: 0.5, standard: 0.5, high: 0.5,
});

/**
 * AQ-18 (a browser adaptation, no original): whether the dynamic scale's side test runs, per class -- whatever the
 * preset. Not on a software rasteriser: its frame time follows the pixels by construction, so the floor is where a slow
 * page belongs, and the test's return to the cap is a drawing buffer of four times the pixels (sixteen after a raised
 * cap) on the adapter least able to make one -- the field row of 2026-11-11 (Microsoft Basic Render Driver: the context
 * lost seconds after the ratio went 0.38 -> 1.5). The cost: a software page bound by our own code and not by its pixels
 * stays at its floor, as every page did before the side test.
 */
export const CLASS_SIDE_TEST_ADAPTATION: Readonly<Record<DeviceClass, boolean>> = Object.freeze({
  xbox: true, software: false, touch: true, lowMemory: true, standard: true, high: true,
});

/** The probe's length, seconds of drawn frames (a browser adaptation). */
export const PROBE_SECONDS_ADAPTATION = 3;
/** Above this mean frame time, ms, the start drops one preset (a browser adaptation). */
export const PROBE_DOWN_MS_ADAPTATION = 20;
/** Under this mean frame time, ms, at full scale throughout, the start rises one preset (a browser adaptation). */
export const PROBE_UP_MS_ADAPTATION = 10;
/**
 * A frame longer than this, ms, is a stall -- a hidden tab's return, a long collection, a map's arrival -- not the page's
 * rate: it restarts the probe's window and is not counted (a browser adaptation; VS-7 review F1).
 */
export const PROBE_FRAME_MAX_MS_ADAPTATION = 100;
/** The classes the probe runs for: the others' starts are already their floor or their bar. */
export const PROBED_CLASSES_ADAPTATION: readonly DeviceClass[] = ['standard', 'high'];
/**
 * PROBE-EXPIRY (a browser adaptation, no original; the owner's word of 2026-12-09, "let a saved downgrade expire after a
 * week or a version update, so the game re-measures"): a saved result older than this, ms, is ignored and the next match
 * probes again. A week is the owner's figure; it applies to every saved result, a downgrade or not (re-measuring one that
 * kept the start costs nothing but the probe's 3 s).
 */
export const AUTO_PROBE_EXPIRY_MS_ADAPTATION = 7 * 24 * 60 * 60 * 1000;
/**
 * PROBE-EXPIRY (a browser adaptation, no original): the drawn match time, ms (the fed frames' own real ms, stalls
 * included), after which a probe with no clean window yet gives up for the match, saving nothing; the next match tries
 * again. 60 s: the dynamic scale climbs one step (5 % of the cap) per 4 s at best (`./matchViewport`
 * `ADAPTIVE_V2_ADAPTATION` `stepShare` 0.05, `improveEveryMs` 4000), so from its floor (half the cap) back to the cap is
 * ten steps, 40 s, and a clean window 3 s more; 60 s covers that with a margin and still ends inside a round's first minute.
 */
export const AUTO_PROBE_GIVE_UP_MS_ADAPTATION = 60_000;
/**
 * PROBE-EXPIRY, the sustained rule (a browser adaptation, no original; the coordinator's ruling for the owner's "players
 * with a slow machine lose nothing"): when the bound passes with no clean window, the failure itself is the measurement
 * if, with no page-hidden gap in the bound, at least this share of the bound's fed time was un-stalled AND the scale stood
 * under its cap for at least this share of that un-stalled time -- the page could not hold full resolution for nearly a
 * minute of real frames. 0.8, "most of it": a page that steps down in its first seconds and stays down passes with room
 * (the first 10 s at the cap still leaves 50 of 60); a dip the governor climbs out of, or a bound eaten by stalls, fails.
 */
export const AUTO_PROBE_SUSTAINED_SHARE_ADAPTATION = 0.8;
/** PROBE-EXPIRY: a ratio this close under the cap stands at it (the governor's steps are float sums of the cap's shares). */
const SCALE_AT_CAP_EPSILON = 1e-9;

/**
 * The page key of the probe's result (a browser adaptation), '' once cleared. PROBE-EXPIRY: `{ deviceClass, renderer,
 * preset, savedAt, release }` -- `savedAt` the page clock's ms (`Date.now`) at the save, `release` the page's version
 * (`./console/pageVersion`). The older `{ deviceClass, renderer, preset }` is still read and is expired at once (it has
 * neither), so every player with a saved result re-measures once in the first match after the build that brought this.
 * `how`: 'window' (a clean 3 s window decided) or 'sustained' (`AUTO_PROBE_SUSTAINED_SHARE_ADAPTATION`); absent or
 * anything else reads as 'window'.
 */
export const VIDEO_AUTO_KEY = 's2u.viewer.videoAuto';

/** PROBE-EXPIRY: how a saved result was taken -- a clean window, or the sustained rule at the bound. */
export type ProbeHow = 'window' | 'sustained';

/** The saved result: the preset the probe chose, for the class and the renderer string it ran on; when, and by which release (null: not in the record); how. */
interface AutoSaved { deviceClass: DeviceClass; renderer: string | null; preset: Named; savedAt: number | null; release: string | null; how: ProbeHow }

/** PROBE-EXPIRY: what a saved result is judged against -- the page clock's ms now and the running page's release. */
export interface ProbeStamp { readonly now: number; readonly release: string }
const pageStamp = (): ProbeStamp => ({ now: Date.now(), release: pageVersion() });

const isNamed = (v: unknown): v is Named => (LADDER as readonly unknown[]).includes(v);
function readSaved(read: (key: string) => string | null): AutoSaved | null {
  const raw = read(VIDEO_AUTO_KEY);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof AutoSaved, unknown>> | null;
    if (!v || typeof v !== 'object' || !isNamed(v.preset) || typeof v.deviceClass !== 'string') return null;
    return {
      deviceClass: v.deviceClass as DeviceClass, renderer: typeof v.renderer === 'string' ? v.renderer : null, preset: v.preset,
      savedAt: typeof v.savedAt === 'number' && Number.isFinite(v.savedAt) ? v.savedAt : null,
      release: typeof v.release === 'string' ? v.release : null,
      how: v.how === 'sustained' ? 'sustained' : 'window',
    };
  } catch { return null; }
}
/**
 * PROBE-EXPIRY: a saved result still stands -- saved by this release (a release string on both sides, the same) at most
 * `AUTO_PROBE_EXPIRY_MS_ADAPTATION` ago. A record with no time or no release (the older shape), a clock that has gone
 * back past the save, or no release string on either side: expired, never immortal.
 */
function fresh(s: AutoSaved, at: ProbeStamp): boolean {
  if (s.savedAt === null || !s.release || !at.release || s.release !== at.release) return false;
  const age = at.now - s.savedAt;
  return Number.isFinite(age) && age >= 0 && age <= AUTO_PROBE_EXPIRY_MS_ADAPTATION;
}
/**
 * The saved result when it was made on this class and this renderer string (a renderer change runs the probe again) and
 * has not expired (PROBE-EXPIRY, `fresh`).
 */
function savedFor(cls: DeviceClass, renderer: string | null, read: (key: string) => string | null, at: ProbeStamp): AutoSaved | null {
  const s = readSaved(read);
  return s && s.deviceClass === cls && s.renderer === renderer && fresh(s, at) ? s : null;
}

/** What Automatic draws: the probe's saved preset for this class and renderer while it stands (PROBE-EXPIRY), else the class's start. */
export function autoResolved(cls: DeviceClass = pageDeviceClass(), read: (key: string) => string | null = readPreference, renderer: string | null = pageRendererProbe().renderer, at: ProbeStamp = pageStamp()): Rows {
  const s = PROBED_CLASSES_ADAPTATION.includes(cls) ? savedFor(cls, renderer, read, at) : null;
  return s ? { ...PRESET_VALUES[s.preset] } : { ...CLASS_START_ADAPTATION[cls] };
}

/**
 * PROBE-EXPIRY (a browser adaptation): how long ago, ms, the result Automatic draws now was measured; null where it draws
 * the class's start (nothing saved, expired, another class or renderer, or a class not probed). For the settings screen's
 * Detected line and the HD pack report's render-scale line; reading it changes nothing.
 */
export function autoSavedAge(cls: DeviceClass = pageDeviceClass(), read: (key: string) => string | null = readPreference, renderer: string | null = pageRendererProbe().renderer, at: ProbeStamp = pageStamp()): number | null {
  const s = PROBED_CLASSES_ADAPTATION.includes(cls) ? savedFor(cls, renderer, read, at) : null;
  return s && s.savedAt !== null ? at.now - s.savedAt : null;
}

/** PROBE-EXPIRY: how the result Automatic draws now was taken ('window' or 'sustained'); null where it draws the class's start. */
export function autoSavedHow(cls: DeviceClass = pageDeviceClass(), read: (key: string) => string | null = readPreference, renderer: string | null = pageRendererProbe().renderer, at: ProbeStamp = pageStamp()): ProbeHow | null {
  const s = PROBED_CLASSES_ADAPTATION.includes(cls) ? savedFor(cls, renderer, read, at) : null;
  return s ? s.how : null;
}

/** PROBE-EXPIRY: the Detected line's words after the preset -- " (measured 3 days ago)", " (sustained)" after it when so; '' with no result. */
export function detectedProbeWords(ageMs: number | null, how: ProbeHow | null): string {
  if (ageMs === null) return '';
  return ` (measured ${probeAgeWords(ageMs)})${how === 'sustained' ? ' (sustained)' : ''}`;
}

/** PROBE-EXPIRY: an age in plain words -- "less than a day ago", "1 day ago", "3 days ago" (whole days, rounded down). */
export function probeAgeWords(ms: number): string {
  const days = Math.floor(ms / (24 * 60 * 60 * 1000));
  return !(days >= 1) ? 'less than a day ago' : days === 1 ? '1 day ago' : `${days} days ago`;
}

/**
 * PROBE-EXPIRY: the dynamic scale is trading resolution -- its ratio stands under its cap (`./matchViewport`
 * `AdaptiveRatio.snapshot`). Not before the governor's start (no ratio yet), and not above the cap (a lowered cap its next
 * tick has not met: a ceiling change, not a trade). A step down always leaves the ratio under the cap until a climb or the
 * side test's return, so a frame read under the cap is also how a step down inside the probe's window is seen.
 */
export function snapshotBelowCap(s: Pick<RatioSnapshot, 'ratio' | 'cap'>): boolean {
  return typeof s.ratio === 'number' && s.ratio < s.cap - SCALE_AT_CAP_EPSILON;
}

/**
 * VS-10 F2 (a browser adaptation): how many times this page's Restore defaults let the probe's result go. A probe made
 * before a clear never saves after it (its window began under the settings the player has just reset).
 */
let autoClears = 0;

/** Restore defaults: the probe's result let go, so the next match probes again. */
export function clearAutoResolved(write: (key: string, value: string) => void = savePreference): void {
  autoClears++;
  write(VIDEO_AUTO_KEY, '');
}

/** The preset a set of rows stands for on the rows a preset owns (the overlay aside), else null (a class's own start). */
export function presetOfRows(rows: Rows): Named | null {
  const keys = (Object.keys(PRESET_VALUES.balanced) as (keyof Rows)[]).filter((k) => k !== 'overlay');
  return LADDER.find((p) => keys.every((k) => PRESET_VALUES[p][k] === rows[k])) ?? null;
}

/**
 * The first-match probe (the spec §4.4 item 3): fed each drawn frame's real ms once the match's first world frame is drawn
 * (`./matchMount`'s frame loop: after `firstDrawn`, whose gate waits for the scene's compile, `warmEffects`); the first fed
 * frame is skipped (the frame after the loading hold). A stall (`PROBE_FRAME_MAX_MS_ADAPTATION`) or the page hidden
 * restarts the window (review F1). After `PROBE_SECONDS_ADAPTATION` of counted frames their median decides: above
 * `PROBE_DOWN_MS_ADAPTATION` the class's start one preset down, under `PROBE_UP_MS_ADAPTATION` with every frame at full
 * scale one up (held at the ends), else the start itself. The result is saved once; a match that ends sooner saves nothing (the spec's Review focus 4: the next match's
 * probe starts over). VS-10 F2: the probe stops for good, saving nothing, once Automatic is left (`still`, the page's
 * preset read at each frame and again right before the save) or Restore defaults clears the result (`clearAutoResolved`)
 * inside its window -- frames drawn under other settings, or a window the player reset, never decide.
 *
 * PROBE-EXPIRY (a browser adaptation; the owner's word of 2026-12-09, "don't save the result if the measurement window
 * included a stall or a resolution drop"): a frame drawn while the dynamic scale stands under its cap (`scaleBelowCap`,
 * `./matchMount` reads `snapshotBelowCap` of the governor's snapshot) restarts the window and is not counted, as a stall
 * does -- a window measured while the governor already trades resolution says nothing about the preset. With no clean
 * window after `AUTO_PROBE_GIVE_UP_MS_ADAPTATION` of fed frames, a scale held under its cap for most of the bound with no
 * hidden gap and few stalls is itself the measurement (`AUTO_PROBE_SUSTAINED_SHARE_ADAPTATION`: one preset down, how
 * 'sustained'), so a slow machine still keeps its lower preset; anything else gives up for the match (`abandoned`),
 * saving nothing, and the next match probes again. The saved record carries its time, release and how (`VIDEO_AUTO_KEY`).
 */
export class FirstMatchProbe {
  private skipped = false;
  private sumMs = 0;
  private samples: number[] = [];
  private full = true;
  private result: Rows | null = null;
  private unwatch: (() => void) | null = null;
  /** VS-10 F2: stopped for good (Automatic left, or a Restore defaults inside the window): no frame counted, nothing saved. */
  private stopped = false;
  /** PROBE-EXPIRY: the fed frames' ms since the skipped first, stalls and dropped frames included (the give-up's clock). */
  private elapsedMs = 0;
  /** PROBE-EXPIRY: gave up for this match -- no clean window within `AUTO_PROBE_GIVE_UP_MS_ADAPTATION`; nothing saved. */
  private gaveUp = false;
  /** PROBE-EXPIRY, the sustained rule: the fed ms not stalled, and of them the ms drawn with the scale under its cap. */
  private unstalledMs = 0;
  private belowMs = 0;
  /** PROBE-EXPIRY, the sustained rule: the page was hidden while the probe ran (its bound held a gap). */
  private hiddenSeen = false;
  /** VS-10 F2: the page's Restore-defaults count when the probe was made. */
  private readonly clears = autoClears;
  /** PROBE-EXPIRY: the governor reader, the clock and the release the record is stamped with. */
  private readonly scaleBelowCap: () => boolean;
  private readonly now: () => number;
  private readonly release: string;
  constructor(readonly deviceClass: DeviceClass, private readonly renderer: string | null, private readonly write: (key: string, value: string) => void, doc?: ProbeDocument | null, private readonly still: () => boolean = () => true, o: ProbeOptions = {}) {
    this.scaleBelowCap = o.scaleBelowCap ?? (() => false);
    this.now = o.now ?? Date.now;
    this.release = o.release ?? pageVersion();
    if (doc) {
      const hidden = (): void => { if (doc.visibilityState === 'hidden') { this.hiddenSeen = true; this.restart(); } };
      doc.addEventListener('visibilitychange', hidden);
      this.unwatch = () => { doc.removeEventListener('visibilitychange', hidden); };
    }
  }

  /** Done: the result saved (the probe takes no more frames). */
  done(): boolean { return this.result !== null; }

  /** PROBE-EXPIRY: gave up for this match with nothing saved (no clean window in time); it takes no more frames. */
  abandoned(): boolean { return this.gaveUp; }

  /** The window started over: nothing counted yet. */
  restart(): void { this.sumMs = 0; this.samples = []; this.full = true; }

  /** The page's listener let go (the match's teardown, or the result saved). */
  dispose(): void { this.unwatch?.(); this.unwatch = null; }

  /** VS-10 F2: Automatic still chosen and no Restore defaults since the probe was made; once false, stopped for good. */
  private live(): boolean {
    if (!this.stopped && (this.clears !== autoClears || !this.still())) { this.stopped = true; this.dispose(); }
    return !this.stopped;
  }

  /** One drawn frame's real ms and whether the ratio stood at its cap; the resolved rows on the frame that completes it, else null. */
  frame(ms: number, fullScale: boolean): Rows | null {
    if (this.result || !this.live() || !(ms > 0) || !Number.isFinite(ms)) return null;
    if (!this.skipped) { this.skipped = true; return null; }
    this.elapsedMs += ms;
    // A stall (review F1), or PROBE-EXPIRY's resolution traded by the governor: the window restarts, the frame not counted.
    if (ms > PROBE_FRAME_MAX_MS_ADAPTATION) { this.restart(); return this.boundCheck(); }
    this.unstalledMs += ms;
    if (this.scaleBelowCap()) { this.belowMs += ms; this.restart(); return this.boundCheck(); }
    this.sumMs += ms;
    this.samples.push(ms);
    if (!fullScale) this.full = false;
    if (this.sumMs < PROBE_SECONDS_ADAPTATION * 1000) return this.boundCheck();
    const sorted = [...this.samples].sort((a, b) => a - b), mid = sorted.length >> 1;
    const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
    const move = median > PROBE_DOWN_MS_ADAPTATION ? -1 : median < PROBE_UP_MS_ADAPTATION && this.full ? 1 : 0;
    return this.save(move, 'window');
  }

  /** The class's start moved by `move` (held at the ends), saved with its time, release and how; the rows, or null once stopped. */
  private save(move: number, how: ProbeHow): Rows | null {
    const start = presetOfRows(CLASS_START_ADAPTATION[this.deviceClass]) ?? 'balanced';
    const preset = LADDER[Math.max(0, Math.min(LADDER.length - 1, LADDER.indexOf(start) + move))]!;
    const saved: AutoSaved = { deviceClass: this.deviceClass, renderer: this.renderer, preset, savedAt: this.now(), release: this.release, how };
    if (!this.live()) return null;                                   // VS-10 F2: the preset re-read right before the save
    this.write(VIDEO_AUTO_KEY, JSON.stringify(saved));
    this.result = { ...PRESET_VALUES[preset] };
    this.dispose();
    return { ...this.result };
  }

  /**
   * PROBE-EXPIRY: past the bound with no clean window. The sustained rule (`AUTO_PROBE_SUSTAINED_SHARE_ADAPTATION`): no
   * hidden gap, the bound mostly un-stalled, and the scale under its cap for most of that -- one preset down, saved as a
   * slow window's is (how 'sustained'). Otherwise stopped for this match, nothing saved (the next match tries again).
   */
  private boundCheck(): Rows | null {
    if (this.elapsedMs < AUTO_PROBE_GIVE_UP_MS_ADAPTATION) return null;
    const share = AUTO_PROBE_SUSTAINED_SHARE_ADAPTATION;
    if (!this.hiddenSeen && this.unstalledMs >= share * this.elapsedMs && this.belowMs >= share * this.unstalledMs) return this.save(-1, 'sustained');
    this.gaveUp = true; this.stopped = true; this.dispose();
    return null;
  }
}

/** PROBE-EXPIRY: the probe's injected readers -- the governor's trade, the clock and the release (each the page's by default). */
export interface ProbeOptions { scaleBelowCap?: () => boolean; now?: () => number; release?: string }

/**
 * The match's probe, or null: only under Automatic, only for the probed classes, and only while no result is saved for
 * this class and renderer (it runs once until Restore defaults or a renderer change). PROBE-EXPIRY: or until the saved
 * result expires -- a week old, or saved by another release (`AUTO_PROBE_EXPIRY_MS_ADAPTATION`; an older record at once).
 */
/** What the probe listens on for the page hidden (the page's document by default). */
export type ProbeDocument = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { readonly visibilityState: DocumentVisibilityState };

export function firstMatchProbe(preset: Preset, cls: DeviceClass = pageDeviceClass(), o: { read?: (key: string) => string | null; write?: (key: string, value: string) => void; renderer?: string | null; doc?: ProbeDocument | null; still?: () => boolean } & ProbeOptions = {}): FirstMatchProbe | null {
  if (preset !== 'auto' || !PROBED_CLASSES_ADAPTATION.includes(cls)) return null;
  const renderer = 'renderer' in o ? o.renderer ?? null : pageRendererProbe().renderer;
  const now = o.now ?? Date.now, release = o.release ?? pageVersion();
  if (savedFor(cls, renderer, o.read ?? readPreference, { now: now(), release })) return null;
  return new FirstMatchProbe(cls, renderer, o.write ?? savePreference, 'doc' in o ? o.doc : (globalThis.document ?? null), o.still, { scaleBelowCap: o.scaleBelowCap, now, release });
}

/**
 * The dynamic scale's options for a mount: under Automatic the class's floor (`AUTO_FLOOR_SHARE_ADAPTATION`), else VS-3's;
 * AQ-18: under every preset without the side test where the class's has none (`CLASS_SIDE_TEST_ADAPTATION`).
 */
export function autoAdaptiveOptions(preset: Preset, cls: DeviceClass = pageDeviceClass()): Readonly<AdaptiveOptions> {
  const options = preset === 'auto' ? { ...ADAPTIVE_V2_ADAPTATION, floorShare: AUTO_FLOOR_SHARE_ADAPTATION[cls] } : ADAPTIVE_V2_ADAPTATION;
  return CLASS_SIDE_TEST_ADAPTATION[cls] ? options : { ...options, sideTest: false };
}
