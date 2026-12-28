// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_FLOOR_SHARE_ADAPTATION, AUTO_PROBE_EXPIRY_MS_ADAPTATION, AUTO_PROBE_GIVE_UP_MS_ADAPTATION, AUTO_PROBE_SUSTAINED_SHARE_ADAPTATION, autoAdaptiveOptions, autoResolved,
  autoSavedAge, autoSavedHow, CLASS_SIDE_TEST_ADAPTATION, CLASS_START_ADAPTATION, clearAutoResolved, detectedProbeWords, FirstMatchProbe, firstMatchProbe, probeAgeWords, snapshotBelowCap,
  PROBE_FRAME_MAX_MS_ADAPTATION, PROBE_DOWN_MS_ADAPTATION, PROBE_SECONDS_ADAPTATION, PROBE_UP_MS_ADAPTATION, VIDEO_AUTO_KEY,
} from '../src/autoQuality';
import { pageVersion } from '../src/console/pageVersion';
import { detectDeviceClass, pageDeviceClass, resetPageRendererProbeForTest, type DeviceClass } from '../src/deviceClass';
import { GRAPHICS_BACKEND_KEY } from '../src/graphicsBackend';
import { ADAPTIVE_V2_ADAPTATION } from '../src/matchViewport';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import { pagePicture } from '../src/picture';
import { PRESET_VALUES, readVideoSettingsV2, renderCapForV2, VIDEO_SETTINGS_KEY_V2, videoRowsKeeperV2, videoSettingsKeeperV2, type Rows } from '../src/videoSettings';

/**
 * VS-7 (the video settings plan, product track; VS.R7 and the spec §4.4 items 2 and 3): Automatic's start per device
 * class, the first-match probe that moves it once, and the keeper's resolved rows -- each a browser adaptation, no original.
 */

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

/** A storage of its own for the probe's own tests. */
const memory = () => {
  const m = new Map<string, string>();
  return { m, read: (k: string) => m.get(k) ?? null, write: (k: string, v: string) => { m.set(k, v); } };
};
/** `seconds` of drawn frames at `ms` each, plus the skipped first; the rows on the completing frame. */
const feed = (p: FirstMatchProbe, ms: number, seconds: number, fullScale = true): Rows | null => {
  let out: Rows | null = null;
  p.frame(ms, fullScale);                                   // the frame after the loading hold: skipped
  for (let t = 0; t < seconds * 1000; t += ms) { const r = p.frame(ms, fullScale); if (r) out = r; }
  return out;
};

describe('VS-7: the class\'s start (the spec §4.4 item 2)', () => {
  it('each class\'s start equals the table', () => {
    expect(CLASS_START_ADAPTATION.xbox).toEqual({ ...PRESET_VALUES.performance, graphics: 'webgl2', antialias: false, ceiling: 720, renderScalePct: 75, shadows: 'off', frameCap: 30 });
    expect(CLASS_START_ADAPTATION.software).toEqual({ ...PRESET_VALUES.performance, shadows: 'off', ceiling: 720 });
    expect(CLASS_START_ADAPTATION.touch).toEqual({ ...PRESET_VALUES.balanced, shadows: 'off' });
    expect(CLASS_START_ADAPTATION.lowMemory).toEqual(PRESET_VALUES.performance);
    expect(CLASS_START_ADAPTATION.standard).toEqual(PRESET_VALUES.balanced);
    expect(CLASS_START_ADAPTATION.high).toEqual(PRESET_VALUES.quality);
    expect(CLASS_START_ADAPTATION.touch.renderScalePct).toBe(100);                       // Balanced: at most ratio 1
  });

  it('the table hands out copies: a caller cannot change a preset through it', () => {
    const rows = CLASS_START_ADAPTATION.standard as Rows;
    rows.shadows = 'off';
    expect(PRESET_VALUES.balanced.shadows).toBe('medium');
    expect(CLASS_START_ADAPTATION.standard.shadows).toBe('medium');
  });

  it('the floor share table: one value per class (0.5 each, VS-9 tunes it); under Automatic it is the mount\'s, else VS-3\'s', () => {
    const classes: DeviceClass[] = ['xbox', 'software', 'touch', 'lowMemory', 'standard', 'high'];
    expect(Object.keys(AUTO_FLOOR_SHARE_ADAPTATION).sort()).toEqual([...classes].sort());
    for (const c of classes) expect(AUTO_FLOOR_SHARE_ADAPTATION[c]).toBe(0.5);
    expect(autoAdaptiveOptions('auto', 'xbox')).toEqual({ ...ADAPTIVE_V2_ADAPTATION, floorShare: AUTO_FLOOR_SHARE_ADAPTATION.xbox });
    expect(autoAdaptiveOptions('balanced', 'xbox')).toBe(ADAPTIVE_V2_ADAPTATION);
  });

  // AQ-18 (the release review of v0.4.20's batch, 2026-11-11; a browser adaptation): the dynamic scale's side test does
  // not run on the software class -- by the class, whatever the preset (the options are fixed at the mount, and a
  // player changes a preset mid-match).
  it('AQ-18: the side test table -- off for the software class, on for every other; the options carry it under every preset', () => {
    const classes: DeviceClass[] = ['xbox', 'software', 'touch', 'lowMemory', 'standard', 'high'];
    expect(Object.keys(CLASS_SIDE_TEST_ADAPTATION).sort()).toEqual([...classes].sort());
    for (const c of classes) expect(CLASS_SIDE_TEST_ADAPTATION[c], c).toBe(c !== 'software');
    expect(autoAdaptiveOptions('auto', 'software')).toEqual({ ...ADAPTIVE_V2_ADAPTATION, floorShare: AUTO_FLOOR_SHARE_ADAPTATION.software, sideTest: false });
    for (const p of ['performance', 'balanced', 'quality', 'custom'] as const) expect(autoAdaptiveOptions(p, 'software'), p).toEqual({ ...ADAPTIVE_V2_ADAPTATION, sideTest: false });
    for (const c of classes.filter((x) => x !== 'software')) {
      expect(autoAdaptiveOptions('balanced', c), c).toBe(ADAPTIVE_V2_ADAPTATION);        // VS-3's own object, untouched
      expect(autoAdaptiveOptions('auto', c), c).toEqual({ ...ADAPTIVE_V2_ADAPTATION, floorShare: AUTO_FLOOR_SHARE_ADAPTATION[c] });
    }
  });

  it('autoResolved: the class\'s start with nothing saved', () => {
    for (const c of ['xbox', 'software', 'touch', 'lowMemory', 'standard', 'high'] as const) expect(autoResolved(c, () => null, null)).toEqual(CLASS_START_ADAPTATION[c]);
  });
});

describe('VS-7: the first-match probe (the spec §4.4 item 3)', () => {
  it('its values: 3 s, 20 ms down, 10 ms up; it runs for standard and high only, under Automatic only', () => {
    expect([PROBE_SECONDS_ADAPTATION, PROBE_DOWN_MS_ADAPTATION, PROBE_UP_MS_ADAPTATION]).toEqual([3, 20, 10]);
    expect(VIDEO_AUTO_KEY).toBe('s2u.viewer.videoAuto');
    expect(PAGE_SETTING_KEYS).toContain(VIDEO_AUTO_KEY);
    const s = memory();
    for (const c of ['xbox', 'software', 'touch', 'lowMemory'] as const) expect(firstMatchProbe('auto', c, { ...s, renderer: 'R' }), c).toBeNull();
    expect(firstMatchProbe('balanced', 'standard', { ...s, renderer: 'R' })).toBeNull();
    expect(firstMatchProbe('custom', 'standard', { ...s, renderer: 'R' })).toBeNull();
    expect(firstMatchProbe('auto', 'standard', { ...s, renderer: 'R' })).toBeInstanceOf(FirstMatchProbe);
    expect(firstMatchProbe('auto', 'high', { ...s, renderer: 'R' })).toBeInstanceOf(FirstMatchProbe);
  });

  it('above 20 ms: one preset down (standard: Performance; high: Balanced)', () => {
    for (const [c, to] of [['standard', 'performance'], ['high', 'balanced']] as const) {
      const s = memory();
      const p = firstMatchProbe('auto', c, { ...s, renderer: 'R' })!;
      expect(feed(p, 25, PROBE_SECONDS_ADAPTATION), c).toEqual(PRESET_VALUES[to]);
      expect(autoResolved(c, s.read, 'R'), c).toEqual(PRESET_VALUES[to]);
    }
    const s = memory();
    expect(feed(firstMatchProbe('auto', 'standard', { ...s, renderer: 'R' })!, 21, 3)).toEqual(PRESET_VALUES.performance);
  });

  it('MAC-SHARP: a 60 Hz Mac with a named Apple chip starts at full sharpness and keeps it; a slow one is still taken down', () => {
    const M2 = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)';
    const cls = detectDeviceClass({ userAgent: '', renderer: M2, software: false, touch: false, deviceMemory: 8, xboxPick: false });
    const cap = (rows: Rows): number => renderCapForV2(rows.renderScalePct, rows.ceiling, 2, false, 1512, 860).ratioCap;
    expect(cap(autoResolved(cls, () => null, M2))).toBe(2);
    const steady = memory();
    feed(firstMatchProbe('auto', cls, { ...steady, renderer: M2 })!, 16.7, 3);
    expect(cap(autoResolved(cls, steady.read, M2))).toBe(2);
    const slow = memory();
    feed(firstMatchProbe('auto', cls, { ...slow, renderer: M2 })!, 25, 3);
    expect(cap(autoResolved(cls, slow.read, M2))).toBe(1);
    expect(autoAdaptiveOptions('auto', cls)).toMatchObject({ floorShare: 0.5 });             // and in a match down to what it drew before
  });

  it('MAC-SHARP: the start moves the sharpness alone, and a Mac with a result saved as standard has it at its next match', () => {
    const { ceiling: _h, ...high } = CLASS_START_ADAPTATION.high, { ceiling: _s, ...standard } = CLASS_START_ADAPTATION.standard;
    expect(high).toEqual(standard);                                                        // shadows, smoothing, filtering, detail, renderer: as before
    const M2 = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', at = { now: 1000, release: '9.9.9' };
    const cls = detectDeviceClass({ userAgent: '', renderer: M2, software: false, touch: false, deviceMemory: 8, xboxPick: false });
    for (const preset of ['balanced', 'performance'] as const) {
      const s = memory();
      s.write(VIDEO_AUTO_KEY, JSON.stringify({ deviceClass: 'standard', renderer: M2, preset, savedAt: 999, release: '9.9.9', how: 'window' }));
      expect(autoResolved('standard', s.read, M2, at), preset).toEqual(PRESET_VALUES[preset]);   // the record itself still stands
      expect(autoResolved(cls, s.read, M2, at), preset).toEqual(PRESET_VALUES.quality);          // but not for the class the Mac is now
      expect(firstMatchProbe('auto', cls, { ...s, renderer: M2, ...at, now: () => at.now }), preset).toBeInstanceOf(FirstMatchProbe);
    }
  });

  it('under 10 ms at full scale: one preset up (standard: Quality; high held at Quality); not at full scale: unchanged', () => {
    const a = memory();
    expect(feed(firstMatchProbe('auto', 'standard', { ...a, renderer: 'R' })!, 8, 3)).toEqual(PRESET_VALUES.quality);
    const b = memory();
    expect(feed(firstMatchProbe('auto', 'high', { ...b, renderer: 'R' })!, 8, 3)).toEqual(PRESET_VALUES.quality);
    const c = memory();
    expect(feed(firstMatchProbe('auto', 'standard', { ...c, renderer: 'R' })!, 8, 3, false)).toEqual(PRESET_VALUES.balanced);
  });

  it('between the edges (and at exactly 20 ms): the class\'s start unchanged, saved', () => {
    for (const ms of [16.7, 20, 10, 12]) {
      const s = memory();
      expect(feed(firstMatchProbe('auto', 'standard', { ...s, renderer: 'R' })!, ms, 3), String(ms)).toEqual(PRESET_VALUES.balanced);
      expect(s.m.get(VIDEO_AUTO_KEY), String(ms)).toBeTruthy();
    }
  });

  it('the frame after the loading hold is skipped: one long first frame does not drop the start', () => {
    const s = memory();
    const p = firstMatchProbe('auto', 'standard', { ...s, renderer: 'R' })!;
    p.frame(2000, true);                                                                  // the hold's last frame: skipped
    let out: Rows | null = null;
    for (let i = 0; i < 200 && !out; i++) out = p.frame(16.7, true);
    expect(out).toEqual(PRESET_VALUES.balanced);
  });

  it('saves once and does not run again: no second probe while the result stands; a renderer change runs it again', () => {
    const s = memory();
    const p = firstMatchProbe('auto', 'standard', { ...s, renderer: 'R' })!;
    feed(p, 25, 3);
    const saved = s.m.get(VIDEO_AUTO_KEY);
    expect(p.done()).toBe(true);
    expect(p.frame(5, true)).toBeNull();                                                  // done: no more frames taken
    expect(s.m.get(VIDEO_AUTO_KEY)).toBe(saved);
    expect(firstMatchProbe('auto', 'standard', { ...s, renderer: 'R' })).toBeNull();
    expect(firstMatchProbe('auto', 'standard', { ...s, renderer: 'another GPU' })).toBeInstanceOf(FirstMatchProbe);
    expect(autoResolved('standard', s.read, 'another GPU')).toEqual(PRESET_VALUES.balanced);   // the result was another renderer's
  });

  it('review F1: one stall never demotes -- 16.7 ms frames with one 5000 ms frame (a hidden tab\'s return) stay Balanced', () => {
    expect(PROBE_FRAME_MAX_MS_ADAPTATION).toBe(100);
    const s = memory();
    const p = firstMatchProbe('auto', 'standard', { ...s, renderer: 'R' })!;
    p.frame(16.7, true);                                                                  // skipped
    for (let i = 0; i < 60; i++) p.frame(16.7, true);
    expect(p.frame(5000, true)).toBeNull();                                               // the stall: the window restarts, not counted
    let out: Rows | null = null;
    for (let i = 0; i < 400 && !out; i++) out = p.frame(16.7, true);
    expect(out).toEqual(PRESET_VALUES.balanced);
  });

  it('review F1: a GC hitch under the stall edge is outvoted -- the median decides, not the mean', () => {
    const s = memory();
    const p = firstMatchProbe('auto', 'standard', { ...s, renderer: 'R' })!;
    p.frame(16.7, true);
    let out: Rows | null = null;
    for (let i = 0; i < 400 && !out; i++) out = p.frame(i % 10 === 0 ? 95 : 16.7, true);   // a 95 ms frame in ten: mean 24.5, median 16.7
    expect(out).toEqual(PRESET_VALUES.balanced);
  });

  it('review F1: the page hidden restarts the window (a listener while the probe runs, let go at dispose)', () => {
    const s = memory();
    let state: DocumentVisibilityState = 'visible';
    const doc = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
    Object.defineProperty(doc, 'visibilityState', { get: () => state });
    const p = firstMatchProbe('auto', 'standard', { ...s, renderer: 'R', doc })!;
    p.frame(16.7, true);
    for (let t = 0; t < 2000; t += 16.7) expect(p.frame(16.7, true)).toBeNull();          // 2 s
    state = 'hidden'; doc.dispatchEvent(new Event('visibilitychange'));
    state = 'visible'; doc.dispatchEvent(new Event('visibilitychange'));
    for (let t = 0; t < 2000; t += 16.7) expect(p.frame(16.7, true)).toBeNull();          // 2 s more: 4 s fed, the window only 2 s
    let out: Rows | null = null;
    for (let i = 0; i < 100 && !out; i++) out = p.frame(16.7, true);
    expect(out).toEqual(PRESET_VALUES.balanced);
    const q = firstMatchProbe('auto', 'standard', { ...memory(), renderer: 'R', doc })!;
    const restart = vi.spyOn(q, 'restart');
    q.dispose();
    state = 'hidden'; doc.dispatchEvent(new Event('visibilitychange'));
    expect(restart).not.toHaveBeenCalled();
  });

  it('Review focus 4: a match that ends before 3 s saves nothing; the next match\'s probe starts over', () => {
    const s = memory();
    const first = firstMatchProbe('auto', 'standard', { ...s, renderer: 'R' })!;
    expect(feed(first, 25, 2.5)).toBeNull();
    expect(s.m.has(VIDEO_AUTO_KEY)).toBe(false);
    expect(autoResolved('standard', s.read, 'R')).toEqual(PRESET_VALUES.balanced);
    const next = firstMatchProbe('auto', 'standard', { ...s, renderer: 'R' })!;
    expect(next).toBeInstanceOf(FirstMatchProbe);
    expect(feed(next, 25, 1)).toBeNull();                                                 // the first match's 2.5 s not carried over
    expect(s.m.has(VIDEO_AUTO_KEY)).toBe(false);
  });
});

describe('VS-10 F2: the probe saves only for frames drawn under Automatic, untouched since the match began', () => {
  /** A match's probe on a store of its own, its keeper the page's stand-in (`./matchMount` passes the same `still`). */
  const mount = () => {
    const s = memory();
    const keeper = videoSettingsKeeperV2(s.read, s.write);
    const p = firstMatchProbe(keeper.get().preset, 'standard', { ...s, renderer: 'R', doc: null, still: () => keeper.get().preset === 'auto' } as Parameters<typeof firstMatchProbe>[2])!;
    expect(p).toBeInstanceOf(FirstMatchProbe);
    return { s, keeper, p };
  };

  it('Restore defaults inside the window saves nothing', () => {
    const { s, keeper, p } = mount();
    expect(feed(p, 25, 1.5)).toBeNull();
    keeper.restoreDefaults();
    expect(keeper.get().preset).toBe('auto');                                             // Automatic again, yet not the window's own
    expect(feed(p, 25, PROBE_SECONDS_ADAPTATION)).toBeNull();
    expect(s.m.get(VIDEO_AUTO_KEY) ?? '').toBe('');
    expect(firstMatchProbe('auto', 'standard', { ...s, renderer: 'R', doc: null })).toBeInstanceOf(FirstMatchProbe);   // the next match probes again
  });

  it('a preset press inside the window saves nothing (its frames drawn under other settings)', () => {
    const { s, keeper, p } = mount();
    expect(feed(p, 25, 1.5)).toBeNull();
    keeper.set({ preset: 'balanced' });
    expect(feed(p, 25, PROBE_SECONDS_ADAPTATION)).toBeNull();
    keeper.set({ preset: 'auto' });                                                         // back to Automatic: the probe stays stopped
    expect(feed(p, 25, PROBE_SECONDS_ADAPTATION)).toBeNull();
    expect(s.m.has(VIDEO_AUTO_KEY)).toBe(false);
  });

  it('an untouched Automatic still saves', () => {
    const { s, p } = mount();
    expect(feed(p, 25, PROBE_SECONDS_ADAPTATION)).toEqual(PRESET_VALUES.performance);
    expect(JSON.parse(s.m.get(VIDEO_AUTO_KEY)!)).toMatchObject({ deviceClass: 'standard', renderer: 'R', preset: 'performance' });
  });

  it('the match\'s frame line feeds the probe nothing once Automatic is left, and the probe re-reads the preset', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/matchMount.ts'), 'utf8');   // a path (jsdom's URL is not node's)
    // PROBE-EXPIRY: the line gained the governor reader (`scaleBelowCap`); the `still` it passes is unchanged.
    expect(src).toContain("let autoProbe = firstMatchProbe(videoV2.get().preset, undefined, { still: () => videoV2.get().preset === 'auto', scaleBelowCap: () => snapshotBelowCap(adaptiveRatio.snapshot()) });");
    const line = src.indexOf("if (autoProbe && videoV2.get().preset !== 'auto') { autoProbe.dispose(); autoProbe = null; }");
    expect(line).toBeGreaterThan(-1);
    expect(src.indexOf('autoProbe.frame(frameTime.real() * 1000')).toBeGreaterThan(line);   // the drop comes before the feed
  });
});

/**
 * PROBE-EXPIRY (product track, a browser adaptation with no original; the owner, 2026-12-09: "Stop saving a bad first
 * impression"): a window measured while the dynamic scale trades resolution saves nothing; no clean window within the
 * bound gives up for the match; a saved result expires after a week or on another release, and an old record at once.
 */
describe('PROBE-EXPIRY: no save from a tainted window; a saved result expires', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const T0 = Date.UTC(2026, 11, 9, 12);
  const REL = '0.4.41';
  type Named = 'performance' | 'balanced' | 'quality';
  /** A record in the shape this build saves, made `daysAgo` days before T0 by `release` (undefined: no release key). */
  const record = (preset: Named, daysAgo: number, release: string | undefined = REL): string =>
    JSON.stringify({ deviceClass: 'standard', renderer: 'R', preset, savedAt: T0 - daysAgo * DAY, ...(release === undefined ? {} : { release }) });
  const store = (raw?: string) => { const s = memory(); if (raw !== undefined) s.m.set(VIDEO_AUTO_KEY, raw); return s; };
  const probe = (s: ReturnType<typeof memory>, o: { below?: () => boolean; now?: () => number; release?: string } = {}) =>
    firstMatchProbe('auto', 'standard', { read: s.read, write: s.write, renderer: 'R', doc: null, now: o.now ?? (() => T0), release: o.release ?? REL, scaleBelowCap: o.below });
  const resolvedOn = (s: ReturnType<typeof memory>, now = T0, release = REL): Rows => autoResolved('standard', s.read, 'R', { now, release });

  it('its values: a saved result lives 7 days; the probe gives up after 60 s of drawn match without a clean window', () => {
    expect(AUTO_PROBE_EXPIRY_MS_ADAPTATION).toBe(7 * DAY);
    expect(AUTO_PROBE_GIVE_UP_MS_ADAPTATION).toBe(60_000);
  });

  it('the scale reader: below the cap is a trade; at the cap, before the start or a float sum at the cap is not', () => {
    expect(snapshotBelowCap({ ratio: 0.95, cap: 1 })).toBe(true);
    expect(snapshotBelowCap({ ratio: 0.5, cap: 1 })).toBe(true);
    expect(snapshotBelowCap({ ratio: 1, cap: 1 })).toBe(false);
    expect(snapshotBelowCap({ ratio: 1 - 1e-12, cap: 1 })).toBe(false);
    expect(snapshotBelowCap({ ratio: null, cap: 1 })).toBe(false);
    expect(snapshotBelowCap({ ratio: 1.5, cap: 1 })).toBe(false);                         // a lowered cap the next tick has not met
  });

  it('a 22 ms median window with the scale below the cap saves nothing', () => {
    const s = store();
    const p = probe(s, { below: () => true })!;
    expect(feed(p, 22, PROBE_SECONDS_ADAPTATION)).toBeNull();
    expect(s.m.has(VIDEO_AUTO_KEY)).toBe(false);
    expect(p.done()).toBe(false);
  });

  it('the same window with the scale at the cap saves the downgrade as today, stamped with its time and release', () => {
    const s = store();
    const p = probe(s, { below: () => false })!;
    expect(feed(p, 22, PROBE_SECONDS_ADAPTATION)).toEqual(PRESET_VALUES.performance);
    expect(JSON.parse(s.m.get(VIDEO_AUTO_KEY)!)).toEqual({ deviceClass: 'standard', renderer: 'R', preset: 'performance', savedAt: T0, release: REL, how: 'window' });
    expect(resolvedOn(s)).toEqual(PRESET_VALUES.performance);
  });

  it('a step down inside the window restarts it: only a clean window after it decides', () => {
    const s = store();
    let low = false;
    const p = probe(s, { below: () => low })!;
    p.frame(22, true);                                                                    // skipped
    for (let t = 0; t < 2000; t += 22) expect(p.frame(22, true)).toBeNull();              // 2 s at the cap
    low = true;
    for (let i = 0; i < 10; i++) expect(p.frame(22, false)).toBeNull();                   // the governor trades: the window is dropped
    low = false;
    for (let t = 0; t < 2800; t += 22) expect(p.frame(22, true)).toBeNull();              // 2.8 s clean: not yet a window
    let out: Rows | null = null;
    for (let i = 0; i < 50 && !out; i++) out = p.frame(22, true);
    expect(out).toEqual(PRESET_VALUES.performance);
  });

  it('a stall inside the window restarts it as today', () => {
    const s = store();
    const p = probe(s, { below: () => false })!;
    p.frame(22, true);
    for (let t = 0; t < 2000; t += 22) p.frame(22, true);
    expect(p.frame(PROBE_FRAME_MAX_MS_ADAPTATION + 50, true)).toBeNull();
    for (let t = 0; t < 2800; t += 22) expect(p.frame(22, true)).toBeNull();
    let out: Rows | null = null;
    for (let i = 0; i < 50 && !out; i++) out = p.frame(22, true);
    expect(out).toEqual(PRESET_VALUES.performance);
  });

  // PROBE-EXPIRY sustained rule: a scale below the cap all the bound IS a measurement (the tests below); here it is below
  // only half of it (one second in two), never long enough at the cap for a window: nothing saved.
  it('no clean window within the bound and the scale below the cap only half of it: nothing saved, the next match probes again', () => {
    const s = store();
    let t = 0;
    const p = probe(s, { below: () => Math.floor(t / 1000) % 2 === 0 })!;
    p.frame(22, true);
    let out: Rows | null = null;
    for (; t < AUTO_PROBE_GIVE_UP_MS_ADAPTATION + 1000; t += 22) { const r = p.frame(22, true); if (r) out = r; }
    expect(out).toBeNull();
    expect(p.abandoned()).toBe(true);
    expect(p.done()).toBe(false);
    expect(p.frame(22, true)).toBeNull();
    expect(s.m.has(VIDEO_AUTO_KEY)).toBe(false);
    expect(resolvedOn(s)).toEqual(PRESET_VALUES.balanced);                               // the class start, nothing saved
    const next = probe(s, { below: () => false })!;
    expect(next).toBeInstanceOf(FirstMatchProbe);
    expect(feed(next, 22, PROBE_SECONDS_ADAPTATION)).toEqual(PRESET_VALUES.performance);
  });

  it('stalls every 2 s also run out the bound: nothing saved', () => {
    const s = store();
    const p = probe(s, { below: () => false })!;
    p.frame(22, true);
    for (let t = 0; t < AUTO_PROBE_GIVE_UP_MS_ADAPTATION + 5000; t += 22) {
      p.frame(Math.floor(t / 22) % 90 === 89 ? 500 : 22, true);
    }
    expect(p.abandoned()).toBe(true);
    expect(s.m.has(VIDEO_AUTO_KEY)).toBe(false);
  });

  it('the sustained share: 0.8 of the bound', () => {
    expect(AUTO_PROBE_SUSTAINED_SHARE_ADAPTATION).toBe(0.8);
  });

  it('a page whose governor steps down within the first seconds and stays below the cap for the whole bound saves the downgrade with how sustained', () => {
    for (const [cls, to] of [['standard', 'performance'], ['high', 'balanced']] as const) {
      const s = store();
      let t = 0;
      const p = firstMatchProbe('auto', cls, { read: s.read, write: s.write, renderer: 'R', doc: null, now: () => T0, release: REL, scaleBelowCap: () => t >= 2000 })!;
      p.frame(30, true);
      let out: Rows | null = null;
      for (; t < AUTO_PROBE_GIVE_UP_MS_ADAPTATION + 1000 && !out; t += 30) out = p.frame(30, t < 2000);
      expect(out, cls).toEqual(PRESET_VALUES[to]);
      expect(p.done(), cls).toBe(true);
      expect(p.abandoned(), cls).toBe(false);
      expect(t, cls).toBeGreaterThanOrEqual(AUTO_PROBE_GIVE_UP_MS_ADAPTATION - 30);   // decided at the bound, not before
      expect(JSON.parse(s.m.get(VIDEO_AUTO_KEY)!), cls).toEqual({ deviceClass: cls, renderer: 'R', preset: to, savedAt: T0, release: REL, how: 'sustained' });
      expect(autoResolved(cls, s.read, 'R', { now: T0, release: REL }), cls).toEqual(PRESET_VALUES[to]);
      expect(autoSavedHow(cls, s.read, 'R', { now: T0, release: REL }), cls).toBe('sustained');
    }
  });

  it('a page below the cap only for the first 10 s and at the cap after saves from a clean window, or keeps the start when that window is fast', () => {
    for (const [ms, want] of [[22, 'performance'], [16.7, 'balanced']] as const) {
      const s = store();
      let t = 0;
      const p = probe(s, { below: () => t < 10_000 })!;
      p.frame(ms, true);
      let out: Rows | null = null;
      for (; t < AUTO_PROBE_GIVE_UP_MS_ADAPTATION && !out; t += ms) out = p.frame(ms, t >= 10_000);
      expect(out, String(ms)).toEqual(PRESET_VALUES[want]);
      expect(t, String(ms)).toBeLessThan(14_000);                                         // the clean window after the 10 s
      expect(JSON.parse(s.m.get(VIDEO_AUTO_KEY)!), String(ms)).toMatchObject({ preset: want, how: 'window' });
    }
  });

  it('a bound eaten by stalls saves nothing, even with the scale below the cap', () => {
    const s = store();
    const p = probe(s, { below: () => true })!;
    p.frame(22, true);
    for (let i = 0; i < 4000 && !p.abandoned(); i++) expect(p.frame(i % 10 === 9 ? 500 : 22, false)).toBeNull();   // 500 ms stalled in each 698
    expect(p.abandoned()).toBe(true);
    expect(s.m.has(VIDEO_AUTO_KEY)).toBe(false);
  });

  it('a bound with a hidden gap saves nothing, even with the scale below the cap', () => {
    const s = store();
    let state: DocumentVisibilityState = 'visible';
    const doc = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
    Object.defineProperty(doc, 'visibilityState', { get: () => state });
    const p = firstMatchProbe('auto', 'standard', { read: s.read, write: s.write, renderer: 'R', doc, now: () => T0, release: REL, scaleBelowCap: () => true })!;
    p.frame(30, false);
    for (let t = 0; t < 20_000; t += 30) expect(p.frame(30, false)).toBeNull();
    state = 'hidden'; doc.dispatchEvent(new Event('visibilitychange'));
    state = 'visible'; doc.dispatchEvent(new Event('visibilitychange'));
    for (let t = 0; t < 45_000; t += 30) expect(p.frame(30, false)).toBeNull();
    expect(p.abandoned()).toBe(true);
    expect(s.m.has(VIDEO_AUTO_KEY)).toBe(false);
  });

  it('the how field round-trips; a record without it, or with an unknown one, reads as window', () => {
    const at = { now: T0, release: REL };
    const withHow = (how: unknown): string => JSON.stringify({ deviceClass: 'standard', renderer: 'R', preset: 'performance', savedAt: T0 - DAY, release: REL, how });
    expect(autoSavedHow('standard', store(withHow('sustained')).read, 'R', at)).toBe('sustained');
    expect(autoSavedHow('standard', store(withHow('window')).read, 'R', at)).toBe('window');
    expect(autoSavedHow('standard', store(withHow('later')).read, 'R', at)).toBe('window');
    const old = store(record('performance', 1));
    expect(autoSavedHow('standard', old.read, 'R', at)).toBe('window');
    expect(resolvedOn(old)).toEqual(PRESET_VALUES.performance);                         // still read: honoured as before
    expect(autoSavedHow('standard', store().read, 'R', at)).toBeNull();
    expect(autoSavedHow('standard', store(record('performance', 8)).read, 'R', at)).toBeNull();   // expired: none
  });

  it('the Detected line words: the age, and sustained when it applies; nothing with no result', () => {
    expect(detectedProbeWords(3 * DAY, 'window')).toBe(' (measured 3 days ago)');
    expect(detectedProbeWords(3 * DAY, 'sustained')).toBe(' (measured 3 days ago) (sustained)');
    expect(detectedProbeWords(null, null)).toBe('');
  });

  it('a saved downgrade 8 days old is ignored and re-measured', () => {
    const s = store(record('performance', 8));
    expect(resolvedOn(s)).toEqual(PRESET_VALUES.balanced);
    expect(probe(s)).toBeInstanceOf(FirstMatchProbe);
    expect(autoSavedAge('standard', s.read, 'R', { now: T0, release: REL })).toBeNull();
  });

  it('a saved downgrade from another release is ignored and re-measured', () => {
    const s = store(record('performance', 1, '0.4.40'));
    expect(resolvedOn(s)).toEqual(PRESET_VALUES.balanced);
    expect(probe(s)).toBeInstanceOf(FirstMatchProbe);
  });

  it('a saved downgrade 6 days old on the same release is honoured', () => {
    const s = store(record('performance', 6));
    expect(resolvedOn(s)).toEqual(PRESET_VALUES.performance);
    expect(probe(s)).toBeNull();
    expect(autoSavedAge('standard', s.read, 'R', { now: T0, release: REL })).toBe(6 * DAY);
  });

  it('a saved result that kept the start follows the same rule', () => {
    expect(probe(store(record('balanced', 8)))).toBeInstanceOf(FirstMatchProbe);
    expect(probe(store(record('balanced', 2)))).toBeNull();
    expect(probe(store(record('balanced', 2, '0.4.40')))).toBeInstanceOf(FirstMatchProbe);
  });

  it('an old-shape record (no time, no release) is expired at once, and so is one missing either', () => {
    for (const raw of [
      JSON.stringify({ deviceClass: 'standard', renderer: 'R', preset: 'performance' }),
      JSON.stringify({ deviceClass: 'standard', renderer: 'R', preset: 'performance', savedAt: T0 - DAY }),
      JSON.stringify({ deviceClass: 'standard', renderer: 'R', preset: 'performance', release: REL }),
    ]) {
      const s = store(raw);
      expect(resolvedOn(s), raw).toEqual(PRESET_VALUES.balanced);
      expect(probe(s), raw).toBeInstanceOf(FirstMatchProbe);
      expect(s.m.get(VIDEO_AUTO_KEY), raw).toBe(raw);                                     // read only: nothing in storage changes
    }
  });

  it('a backwards clock expires the record: a time saved after now is never honoured', () => {
    const s = store(record('performance', -1));
    expect(resolvedOn(s)).toEqual(PRESET_VALUES.balanced);
    expect(probe(s)).toBeInstanceOf(FirstMatchProbe);
  });

  it('a missing release string expires the record: on the page or in the record', () => {
    expect(resolvedOn(store(record('performance', 1)), T0, '')).toEqual(PRESET_VALUES.balanced);
    expect(resolvedOn(store(record('performance', 1, '')), T0, '')).toEqual(PRESET_VALUES.balanced);
    expect(resolvedOn(store(record('performance', 1, '')))).toEqual(PRESET_VALUES.balanced);
    expect(probe(store(record('performance', 1)), { release: '' })).toBeInstanceOf(FirstMatchProbe);
  });

  it('Restore defaults and a renderer change run the probe again, as before', () => {
    const s = store(record('performance', 1));
    expect(probe(s)).toBeNull();
    expect(firstMatchProbe('auto', 'standard', { read: s.read, write: s.write, renderer: 'another GPU', doc: null, now: () => T0, release: REL })).toBeInstanceOf(FirstMatchProbe);
    expect(autoResolved('standard', s.read, 'another GPU', { now: T0, release: REL })).toEqual(PRESET_VALUES.balanced);
    clearAutoResolved(s.write);
    expect(s.m.get(VIDEO_AUTO_KEY)).toBe('');
    expect(probe(s)).toBeInstanceOf(FirstMatchProbe);
  });

  it('the storage shape round-trips; an unknown future shape is ignored without a throw', () => {
    const s = store();
    let now = T0;
    feed(probe(s, { now: () => now })!, 22, PROBE_SECONDS_ADAPTATION);
    now = T0 + 3 * DAY;
    expect(resolvedOn(s, now)).toEqual(PRESET_VALUES.performance);
    expect(autoSavedAge('standard', s.read, 'R', { now, release: REL })).toBe(3 * DAY);
    for (const raw of [
      'not json', '42', '[]', 'null', '""',
      JSON.stringify({ version: 9, entries: [{ preset: 'performance' }] }),
      JSON.stringify({ deviceClass: 'standard', renderer: 'R', preset: 'ultra', savedAt: T0, release: REL }),
      JSON.stringify({ deviceClass: 'standard', renderer: 'R', preset: 'performance', savedAt: 'yesterday', release: REL }),
      JSON.stringify({ deviceClass: 'standard', renderer: 'R', preset: 'performance', savedAt: T0, release: 41 }),
    ]) {
      const t = store(raw);
      expect(() => resolvedOn(t), raw).not.toThrow();
      expect(resolvedOn(t), raw).toEqual(PRESET_VALUES.balanced);
      expect(probe(t), raw).toBeInstanceOf(FirstMatchProbe);
    }
  });

  it('the age in plain words, for the Detected line and the report', () => {
    expect(probeAgeWords(0)).toBe('less than a day ago');
    expect(probeAgeWords(DAY - 1)).toBe('less than a day ago');
    expect(probeAgeWords(DAY)).toBe('1 day ago');
    expect(probeAgeWords(3 * DAY + 5)).toBe('3 days ago');
  });

  it('the match wires the reader from the governor snapshot, and the report reads the record age', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/matchMount.ts'), 'utf8');
    expect(src).toContain('scaleBelowCap: () => snapshotBelowCap(adaptiveRatio.snapshot())');
    expect(src).toContain('probeSaved: autoSavedAge() !== null, probeAgeMs: autoSavedAge(), probeHow: autoSavedHow()');
    expect(src).not.toContain('readPreference(VIDEO_AUTO_KEY)');
    const options = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/console/adapters/options.ts'), 'utf8');
    expect(options).toContain('detectedProbeWords(autoSavedAge(), autoSavedHow())');
  });
});

describe('VS-7: the keeper\'s Automatic (VS.R7)', () => {
  /** This page's class and renderer string (jsdom: no WebGL context, so no string). */
  const pageClass = (): DeviceClass => pageDeviceClass();
  // PROBE-EXPIRY: the record in the shape this build saves (its time and this page's release); the old shape is expired.
  const savedProbe = (preset: 'performance' | 'balanced' | 'quality'): void => {
    localStorage.setItem(VIDEO_AUTO_KEY, JSON.stringify({ deviceClass: pageClass(), renderer: null, preset, savedAt: Date.now(), release: pageVersion() }));
  };

  it('resolved() under Automatic returns the class\'s start, then the probe\'s saved rows', () => {
    expect(pageClass()).toBe('standard');
    const keeper = videoSettingsKeeperV2();
    expect(keeper.get().preset).toBe('auto');
    const { overlay: _o, ...start } = CLASS_START_ADAPTATION.standard;
    expect(keeper.resolved()).toMatchObject(start);
    savedProbe('performance');
    const { overlay: _p, ...perf } = PRESET_VALUES.performance;
    expect(keeper.resolved()).toMatchObject({ preset: 'auto', ...perf });
  });

  it('Restore defaults clears the saved auto rows (and tells the page, Automatic to Automatic)', () => {
    savedProbe('quality');
    const keeper = videoSettingsKeeperV2();
    const heard: string[] = [];
    const off = keeper.observe((v) => heard.push(`${v.preset} ${v.ceiling}`));
    keeper.restoreDefaults();
    off();
    expect(heard).toEqual(['auto 1440']);                                                 // Quality's native -> the standard start's 1440
    savedProbe('quality');
    keeper.set({ preset: 'balanced' });
    keeper.restoreDefaults();
    expect(localStorage.getItem(VIDEO_AUTO_KEY) ?? '').toBe('');
    const { overlay: _o, ...start } = CLASS_START_ADAPTATION.standard;
    expect(keeper.resolved()).toMatchObject({ preset: 'auto', ...start });
  });

  it('VS-1 review F2, "Not right?": set({ graphics: \'auto\' }) clears a saved Xbox pick; Automatic leaves the Xbox start', () => {
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    expect(pageClass()).toBe('xbox');
    const keeper = videoSettingsKeeperV2();
    const { overlay: _x, ...xbox } = CLASS_START_ADAPTATION.xbox;
    expect(keeper.resolved()).toMatchObject({ preset: 'auto', ...xbox });
    const heard: string[] = [];
    const off = keeper.observe((v) => heard.push(`${v.preset} ${v.ceiling}`));
    keeper.set({ graphics: 'auto' });
    off();
    expect(localStorage.getItem(GRAPHICS_BACKEND_KEY)).toBe('auto');
    expect(pageClass()).toBe('standard');
    expect(keeper.get().preset).toBe('auto');
    const { overlay: _s, ...start } = CLASS_START_ADAPTATION.standard;
    expect(keeper.resolved()).toMatchObject(start);
    expect(heard).toEqual(['auto 1440']);
  });

  it('review F5: with no pick saved, set({ graphics: \'auto\' }) under a certain-signal Xbox keeps Automatic (not Custom)', () => {
    const agent = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(navigator), 'userAgent')!;
    Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox One) Edg/130.0.2849.56' });
    const gl = { getExtension: () => null, getParameter: () => 'ANGLE (AMD, AMD Custom GPU 0405 Direct3D11 vs_5_0 ps_5_0, D3D11)', RENDERER: 0x1f01 };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => gl) as never);
    resetPageRendererProbeForTest();
    try {
      expect(pageDeviceClass()).toBe('xbox');
      const keeper = videoSettingsKeeperV2();
      keeper.set({ graphics: 'auto' });
      expect(keeper.get().preset).toBe('auto');
      expect(keeper.get().graphics).toBe('webgl2');
      expect(localStorage.getItem(GRAPHICS_BACKEND_KEY)).toBeNull();
    } finally {
      Object.defineProperty(navigator, 'userAgent', agent);
      delete (navigator as unknown as Record<string, unknown>).userAgent;
      vi.restoreAllMocks();
      resetPageRendererProbeForTest();
    }
  });

  it('AQ-18: a page on the Microsoft Basic Render Driver (the field row\'s adapter) is the software class, and its scale has no side test under any preset', () => {
    const gl = { getExtension: () => null, getParameter: () => 'ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)', RENDERER: 0x1f01 };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => gl) as never);
    resetPageRendererProbeForTest();
    try {
      expect(pageDeviceClass()).toBe('software');
      for (const p of ['auto', 'performance', 'balanced', 'quality', 'custom'] as const) expect(autoAdaptiveOptions(p).sideTest, p).toBe(false);
    } finally {
      vi.restoreAllMocks();
      resetPageRendererProbeForTest();
    }
  });

  it('VS-12: the page\'s keepers made probe no WebGL (the front end\'s start builds the native rows\' one); their first read under Automatic does, once', () => {
    const kinds: string[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((kind: string) => { kinds.push(kind); return null; }) as never);
    resetPageRendererProbeForTest();
    try {
      const rows = videoRowsKeeperV2();
      const keeper = videoSettingsKeeperV2();
      expect(kinds).toEqual([]);
      rows.get();                                                                          // the VIDEO OPTIONS screen's rows drawn
      expect(kinds.length).toBeGreaterThan(0);
      const made = kinds.length;
      keeper.get();
      expect(kinds.length).toBe(made);                                                     // the probe is the page's, once
    } finally {
      vi.restoreAllMocks();
      resetPageRendererProbeForTest();
    }
  });

  it('the clear changes only the pick: certain signals still detect the Xbox', () => {
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    videoSettingsKeeperV2().set({ graphics: 'auto' });
    expect(localStorage.getItem(GRAPHICS_BACKEND_KEY)).toBe('auto');
    expect(detectDeviceClass({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox One) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.6723.70 Safari/537.36 Edg/130.0.2849.56',
      renderer: 'ANGLE (AMD, AMD Custom GPU 0405 Direct3D11 vs_5_0 ps_5_0, D3D11)', software: false, touch: false, xboxPick: false,
    })).toBe('xbox');
  });

  it('a saved Xbox pick is never cleared unasked: choosing a preset keeps it', () => {
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    const keeper = videoSettingsKeeperV2();
    keeper.set({ preset: 'balanced' });
    expect(localStorage.getItem(GRAPHICS_BACKEND_KEY)).toBe('xbox');
    keeper.set({ preset: 'auto' });
    expect(localStorage.getItem(GRAPHICS_BACKEND_KEY)).toBe('xbox');
    expect(keeper.get().preset).toBe('auto');
    expect(keeper.get().graphics).toBe('webgl2');                                         // the Xbox start never asks for WebGPU
  });
});

/**
 * WM-5a (the weekend mega sprint; product track, a browser adaptation -- the second developer's physical report from his
 * console, not measured by us: the live page stable at 30 fps in the PS2 picture with the 30 fps cap): the Xbox class
 * starts at the 30 cap (its picture's start is `./picture`'s, `test/picture.test.ts`), the touch class with shadows off;
 * a choice the player saved is never moved by a class's start; the other classes unchanged.
 */
describe("WM-5a: the Xbox and touch classes' starts; a saved choice kept", () => {
  const xboxPick = (): void => { localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox'); };
  /** A saved Custom, every row the v2 JSON holds, over the Xbox start's own. */
  const savedCustom = (rows: Partial<Rows>): void => {
    const { detailDistance: _d, graphics: _g, overlay: _o, ...json } = { ...CLASS_START_ADAPTATION.xbox, ...rows };
    localStorage.setItem(VIDEO_SETTINGS_KEY_V2, JSON.stringify({ preset: 'custom', ...json, overlay: 'fps' }));
  };

  it('the Xbox class starts at the 30 cap, and Automatic draws it with nothing saved', () => {
    expect(CLASS_START_ADAPTATION.xbox.frameCap).toBe(30);
    expect(autoResolved('xbox', () => null, null).frameCap).toBe(30);
    xboxPick();
    expect(pageDeviceClass()).toBe('xbox');
    expect(readVideoSettingsV2()).toMatchObject({ preset: 'auto', frameCap: 30, shadows: 'off' });
  });

  it("the touch class starts with shadows off (the Xbox row's lever); its other rows Balanced's", () => {
    expect(CLASS_START_ADAPTATION.touch.shadows).toBe('off');
    const { shadows: _s, ...rest } = CLASS_START_ADAPTATION.touch;
    const { shadows: _b, ...balanced } = PRESET_VALUES.balanced;
    expect(rest).toEqual(balanced);
    expect(autoResolved('touch', () => null, null).shadows).toBe('off');
  });

  it("a saved frame cap is kept on the Xbox class: the class's start never overrides it", () => {
    xboxPick();
    savedCustom({ frameCap: 60 });
    expect(readVideoSettingsV2()).toMatchObject({ preset: 'custom', frameCap: 60 });
    expect(videoSettingsKeeperV2().resolved().frameCap).toBe(60);
  });

  it("a saved shadow tier is kept on the Xbox class: the class's start never overrides it", () => {
    xboxPick();
    savedCustom({ shadows: 'medium' });
    expect(readVideoSettingsV2()).toMatchObject({ preset: 'custom', shadows: 'medium' });
    expect(videoSettingsKeeperV2().resolved().shadows).toBe('medium');
  });

  it("a saved named preset is the player's: Balanced on the Xbox class draws Balanced's cap (Off), not the start's 30", () => {
    xboxPick();
    localStorage.setItem(VIDEO_SETTINGS_KEY_V2, JSON.stringify({ preset: 'balanced', overlay: 'fps' }));
    expect(readVideoSettingsV2()).toMatchObject({ preset: 'balanced', frameCap: PRESET_VALUES.balanced.frameCap, shadows: PRESET_VALUES.balanced.shadows });
  });

  it('the other classes are unchanged: standard Balanced, high Quality, lowMemory Performance, software Performance at 720 with no shadows', () => {
    expect(CLASS_START_ADAPTATION.standard).toEqual(PRESET_VALUES.balanced);
    expect(CLASS_START_ADAPTATION.high).toEqual(PRESET_VALUES.quality);
    expect(CLASS_START_ADAPTATION.lowMemory).toEqual(PRESET_VALUES.performance);
    expect(CLASS_START_ADAPTATION.software).toEqual({ ...PRESET_VALUES.performance, shadows: 'off', ceiling: 720 });
    for (const c of ['standard', 'high', 'lowMemory', 'software'] as const) expect(CLASS_START_ADAPTATION[c].frameCap, c).toBe(0);
  });
});

/** WM-5a (the second reviewer's pin): an Xbox class's start is laid, never written -- no key at all on a first load. */
describe('WM-5a: the Xbox class start writes nothing', () => {
  it('a first load on an Xbox-class page with nothing saved writes no key: not the picture, not the renderer, not the video settings', () => {
    localStorage.clear();
    const agent = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(navigator), 'userAgent')!;
    Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox One) Edg/130.0.2849.56' });
    const gl = { getExtension: () => null, getParameter: () => 'ANGLE (AMD, AMD Custom GPU 0405 Direct3D11 vs_5_0 ps_5_0, D3D11)', RENDERER: 0x1f01 };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => gl) as never);
    resetPageRendererProbeForTest();
    const keys = (): (string | null)[] => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    try {
      expect(pageDeviceClass()).toBe('xbox');
      expect(readVideoSettingsV2()).toMatchObject({ preset: 'auto', frameCap: 30, shadows: 'off', graphics: 'webgl2' });
      const keeper = videoSettingsKeeperV2();
      expect(keeper.resolved()).toMatchObject({ preset: 'auto', frameCap: 30 });
      expect(videoRowsKeeperV2(keeper).get().renderScale).toBe('performance');
      expect(pagePicture().get()).toBe('ps2');
      expect(keys()).toEqual([]);
    } finally {
      Object.defineProperty(navigator, 'userAgent', agent);
      delete (navigator as unknown as Record<string, unknown>).userAgent;
      vi.restoreAllMocks();
      resetPageRendererProbeForTest();
      localStorage.clear();
    }
  });
});

