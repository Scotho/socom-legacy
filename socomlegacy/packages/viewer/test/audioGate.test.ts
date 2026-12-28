// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUDIO_GATE_LINE, AUDIO_GATE_LINE_MS_ADAPTATION, AudioGate, desktopChromium, setAudioGate, type GateNavigator } from '../src/audioGate';
import { WebAudioOut } from '../src/audio';
import { playPreview, TimedAudioOut, type PreviewGame } from '../src/forge/previewAssets';
import { liveUiSounds } from '../src/console/adapters/sounds';
import { publishDisc } from '../src/modern/discStore';
import { publishDiscImage } from '../src/modern/discImage';
import { uiSounds, UI_SOUND_FIRST_CUE_HOLD_MS_ADAPTATION, type UiCue } from '../src/console/sounds';
import type { UiSoundFiles } from '../src/uiSoundHost';
import { CONSOLE_KEYS } from '../src/console/adapters/options';
import { pageSettings } from '../src/pageStore';
import type { AssetSource } from '@s2u/archive';

/**
 * AUDIO-CONSTRUCT-GATE (LATER 2388, LANE AUD; PRODUCT track, a browser adaptation): `../src/audioGate`, the one place a
 * page makes an `AudioContext`, and every site asking it. A fake probe (the silent element's `play()` answered by hand)
 * and a fake constructor that THROWS if called while the device has not answered -- never one that hangs. No browser.
 */

// ---- the fakes -------------------------------------------------------------------------------------------------------
type Answer = 'hold' | 'NotAllowedError' | 'NotSupportedError';
interface Rig { gate: AudioGate; elements: () => number; plays: () => number; answer: () => void; refuse: (name: string) => void; lines: (string | null)[]; timers: { run: () => void; ms: number }[]; fire: () => void }
function rig(o: { active?: boolean; answer?: Answer; noAudio?: boolean } = {}): Rig {
  let elements = 0, plays = 0;
  let pending: { ok: () => void; no: (e: unknown) => void } | null = null;
  const lines: (string | null)[] = [];
  const timers: { run: () => void; ms: number }[] = [];
  const gate = new AudioGate({
    active: () => o.active ?? true,
    element: () => {
      if (o.noAudio) return null;
      elements++;
      return { play: () => {
        plays++;
        if (o.answer === 'NotSupportedError') return Promise.reject(Object.assign(new Error('no'), { name: 'NotSupportedError' }));
        return new Promise<void>((ok, no) => { pending = { ok, no }; });
      } };
    },
    setTimeout: (run, ms) => { timers.push({ run, ms }); return timers.length; },
    clearTimeout: (id) => { timers[(id as number) - 1] = { run: () => undefined, ms: -1 }; },
    line: (t) => { lines.push(t); },
  });
  return {
    gate, lines, timers, elements: () => elements, plays: () => plays,
    answer: () => { const p = pending; pending = null; p?.ok(); },
    refuse: (name) => { const p = pending; pending = null; p?.no(Object.assign(new Error(name), { name })); },
    fire: () => { for (const t of timers.splice(0)) if (t.ms >= 0) t.run(); },
  };
}
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

/** A fake context good enough for `WebAudioOut.prepare`; the constructor THROWS while `forbid` is set. */
let forbid = false, constructed = 0, starts = 0;
class Ctx {
  state = 'running'; sampleRate = 48_000; currentTime = 0; destination = { channelCount: 2, maxChannelCount: 2 };
  readonly listeners: (() => void)[] = [];
  constructor() { if (forbid) throw new Error('the AudioContext constructor was called while the device had not answered'); constructed++; }
  createGain() { return { gain: { value: 1, setTargetAtTime() {}, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
  createConvolver() { return { buffer: null, connect() {}, disconnect() {} }; }
  createBuffer(c: number, n: number, rate: number) { return { numberOfChannels: c, length: n, sampleRate: rate, copyToChannel() {}, getChannelData: () => new Float32Array(n) }; }
  createBufferSource() { return { buffer: null, onended: null, connect() {}, disconnect() {}, start() { starts++; }, stop() {} }; }
  addEventListener(_t: string, fn: () => void) { this.listeners.push(fn); }
  removeEventListener() {}
  resume(): Promise<void> { return Promise.resolve(); }
  close(): Promise<void> { return Promise.resolve(); }
}
const g = globalThis as unknown as { AudioContext?: unknown };
let wasCtx: unknown, wasGate: AudioGate | null = null;
beforeEach(() => { wasCtx = g.AudioContext; g.AudioContext = Ctx; forbid = false; constructed = 0; starts = 0; });
afterEach(() => { g.AudioContext = wasCtx; if (wasGate) { setAudioGate(wasGate); wasGate = null; } localStorage.clear(); });
const use = (r: Rig): Rig => { const was = setAudioGate(r.gate); wasGate ??= was; return r; };

// ---- (8), (9): where the gate acts -----------------------------------------------------------------------------------
const UA = (s: string): GateNavigator['userAgent'] => s;
const hints = (brands: string[], platform: string, mobile = false): GateNavigator['userAgentData'] => ({ brands: brands.map((brand) => ({ brand })), platform, mobile });
describe('AUDIO-CONSTRUCT-GATE scope: Chrome-family desktop only (the owner)', () => {
  it('(9) desktop Chrome, Edge and another Chromium brand on Windows, macOS, Linux and Chrome OS: active', () => {
    for (const [brands, platform] of [[['Chromium', 'Google Chrome'], 'Windows'], [['Chromium', 'Microsoft Edge'], 'Windows'], [['Chromium', 'Opera'], 'macOS'], [['Chromium', 'Brave'], 'Linux'], [['Chromium', 'Google Chrome'], 'Chrome OS']] as const) {
      expect(desktopChromium({ userAgent: UA('Mozilla/5.0 (X) Chrome/130'), userAgentData: hints([...brands], platform) }), `${brands.join('+')} on ${platform}`).toBe(true);
    }
  });
  it('(8) NOT desktop Chromium -- Firefox, Safari, Android Chrome, iPhone, the Xbox Edge, the host app, an unnamed browser, no hints: inactive', () => {
    const cases: [string, GateNavigator | null, boolean?][] = [
      ['Firefox (no client hints)', { userAgent: UA('Mozilla/5.0 (Windows NT 10.0; rv:130.0) Gecko/20100101 Firefox/130.0') }],
      ['Safari (no client hints)', { userAgent: UA('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15') }],
      ['Android Chrome (mobile)', { userAgent: UA('Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile'), userAgentData: hints(['Chromium', 'Google Chrome'], 'Android', true) }],
      ['iPhone', { userAgent: UA('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile Safari/604.1') }],
      ['the Xbox Edge (Xbox in the string)', { userAgent: UA('Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox Series X) Chrome/130 Edg/130'), userAgentData: hints(['Chromium', 'Microsoft Edge'], 'Windows') }],
      ['the host app (its flag)', { userAgent: UA('Mozilla/5.0 (Windows NT 10.0) Chrome/130'), userAgentData: hints(['Chromium'], 'Windows') }, true],
      ['an unnamed browser (no Chromium brand)', { userAgent: UA('Mozilla/5.0 Something/1.0'), userAgentData: hints(['Somebrowser'], 'Windows') }],
      ['no userAgentData (a plain-http LAN address)', { userAgent: UA('Mozilla/5.0 (Windows NT 10.0) Chrome/130') }],
      ['no navigator', null],
      ['an unknown platform', { userAgent: UA('Mozilla/5.0 Chrome/130'), userAgentData: hints(['Chromium'], 'Fuchsia') }],
    ];
    for (const [name, nav, hostApp] of cases) {
      expect(desktopChromium(nav, hostApp ?? false), name).toBe(false);
      // and on such a page: the constructor runs synchronously in the same call, the element is never made, no line
      const r = use(rig({ active: desktopChromium(nav, hostApp ?? false) }));
      const before = constructed;
      const out = new WebAudioOut(); out.prepare();
      expect(constructed - before, `${name}: made at once`).toBe(1);
      expect(out.ready, `${name}: ready in the same call`).toBe(true);
      expect(r.elements(), `${name}: no silent element`).toBe(0);
      expect(r.plays(), `${name}: play() not called`).toBe(0);
      expect(r.lines, `${name}: no line`).toEqual([]);
      out.dispose();
    }
  });
});

// ---- (1)-(6): the gate on desktop Chromium -----------------------------------------------------------------------------
describe('AUDIO-CONSTRUCT-GATE on desktop Chromium', () => {
  it('(1) the probe never answers: prepare (page start, setData), unlock (a gesture) and context() call the constructor 0 times; past the bound the line shows', async () => {
    const r = use(rig());
    forbid = true;
    const out = new WebAudioOut();
    out.prepare();                                         // unlockOn's setTimeout, setData's prepare
    out.unlock();                                          // a gesture
    expect(out.context(), 'context() (voice)').toBeNull();
    await flush();
    expect(constructed).toBe(0);
    expect(out.ready).toBe(false);
    expect(r.plays(), 'one ask for the three').toBe(1);
    expect(r.gate.line()).toBeNull();
    expect(r.timers[0]!.ms).toBe(AUDIO_GATE_LINE_MS_ADAPTATION);
    r.fire();
    expect(r.lines).toEqual([AUDIO_GATE_LINE]);
    expect(r.gate.line()).toBe(AUDIO_GATE_LINE);
    out.dispose();
  });

  it('(2) then it answers: exactly one context, with no further gesture; onRunning fires once; the line goes', async () => {
    const r = use(rig());
    forbid = true;
    const out = new WebAudioOut();
    let ran = 0;
    out.onRunning(() => { ran++; });
    out.prepare(); out.unlock(); out.context();
    r.fire();
    forbid = false;
    r.answer(); await flush();
    expect(constructed, 'one context').toBe(1);
    expect(out.ready).toBe(true);
    expect(ran, 'onRunning once').toBe(1);
    expect(r.lines).toEqual([AUDIO_GATE_LINE, null]);
    expect(r.gate.line()).toBeNull();
    out.prepare(); out.unlock();
    expect(constructed, 'no second').toBe(1);
    out.dispose();
  });

  it('(3) a shared output begun while waiting sounds after the answer; a disposed one makes nothing', async () => {
    const r = use(rig());
    forbid = true;
    const menus = new WebAudioOut();
    menus.prepare();
    const match = new WebAudioOut(menus); match.prepare();     // frontEnd.ts / forge/match.ts: prepared once, while waiting
    const gone = new WebAudioOut(menus); gone.prepare(); gone.dispose();
    expect(match.ready).toBe(false);
    forbid = false;
    r.answer(); await flush();
    expect(constructed, 'the owner only').toBe(1);
    expect(menus.ready).toBe(true);
    expect(match.ready, 'the match prepared itself on the answer').toBe(true);
    expect(match.context(), 'on the owner context').toBe(menus.context());
    expect(gone.ready, 'the disposed one made nothing').toBe(false);
    match.dispose(); menus.dispose();
  });

  it('(4) NotAllowedError (no gesture yet), then a gesture: asked again, no constructor between', async () => {
    const r = use(rig());
    forbid = true;
    const out = new WebAudioOut();
    out.prepare();
    r.refuse('NotAllowedError'); await flush();
    expect(r.gate.state()).toBe('unasked');
    expect(constructed).toBe(0);
    out.unlock();                                           // the gesture
    expect(r.plays(), 'asked again').toBe(2);
    expect(constructed).toBe(0);
    forbid = false;
    r.answer(); await flush();
    expect(constructed).toBe(1);
    out.dispose();
  });

  it('(5) no Audio at all, and NotSupportedError: made as before, synchronously', async () => {
    const a = use(rig({ noAudio: true }));
    const out = new WebAudioOut(); out.prepare();
    expect(out.ready, 'no Audio: made in the same call').toBe(true);
    expect(a.lines).toEqual([]);
    out.dispose();
    const b = use(rig({ answer: 'NotSupportedError' }));
    const out2 = new WebAudioOut(); out2.prepare();
    await flush();
    expect(out2.ready, 'NotSupportedError: made once the refusal is read').toBe(true);
    const out3 = new WebAudioOut(); out3.prepare();
    expect(out3.ready, 'and every later one at once').toBe(true);
    expect(b.plays()).toBe(1);
    out2.dispose(); out3.dispose();
  });

  it('(6) ten gestures while pending: one element, one play', async () => {
    const r = use(rig());
    forbid = true;
    const out = new WebAudioOut();
    for (let i = 0; i < 10; i++) out.unlock();
    await flush();
    expect(r.elements()).toBe(1);
    expect(r.plays()).toBe(1);
    expect(constructed).toBe(0);
    out.dispose();
  });

  it('rule 8: before each NEW context the device is asked again, unless a context of the page runs now', async () => {
    const r = use(rig());
    const a = new WebAudioOut(); a.prepare();
    r.answer(); await flush();
    expect(constructed).toBe(1);                            // running (the fake's state)
    const b = new WebAudioOut(); b.prepare();
    expect(constructed, 'a context runs: made at once').toBe(2);
    expect(r.plays()).toBe(1);
    a.dispose(); b.dispose();
  });
});

// ---- the launcher -------------------------------------------------------------------------------------------------------
const FILES = { soundRdr: new Uint8Array(1), hudui: null, readerc: new Uint8Array(1) } as UiSoundFiles;
const insertDisc = (): void => {
  const source = { read: async () => new Uint8Array(0) } as unknown as AssetSource;
  publishDisc(document, { state: 'reading' }); publishDiscImage(document, source); publishDisc(document, { state: 'ready' });
};
describe('AUDIO-CONSTRUCT-GATE: the launcher (console/adapters/sounds.ts)', () => {
  it('(1)+(2) the first gesture while the device does not answer makes no context and latches nothing; the answer makes one with no further gesture', async () => {
    const r = use(rig());
    forbid = true;
    (window as unknown as { AudioContext: unknown }).AudioContext = Ctx;
    insertDisc();
    const s = liveUiSounds(window, document, { read: async () => ({ files: FILES }), voices: () => (_c: UiCue) => ({ left: new Float32Array([1]), right: new Float32Array([1]), sampleRate: 48_000 }) });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    window.dispatchEvent(new Event('click'));
    window.dispatchEvent(new Event('keydown'));
    await flush();
    expect(constructed, 'no constructor while waiting').toBe(0);
    expect(r.plays(), 'one ask').toBe(1);
    forbid = false;
    r.answer(); await flush();
    expect(constructed, 'made on the answer, no further gesture').toBe(1);
    s.dispose();
  });

  it('sounds off: the first gesture makes no context at all (and asks nothing)', async () => {
    const r = use(rig());
    (window as unknown as { AudioContext: unknown }).AudioContext = Ctx;
    pageSettings.set(CONSOLE_KEYS.sounds, '0');
    const s = liveUiSounds(window, document, { read: async () => ({ files: FILES }), voices: () => (_c: UiCue) => ({ left: new Float32Array([1]), right: new Float32Array([1]), sampleRate: 48_000 }) });
    insertDisc();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    window.dispatchEvent(new Event('click'));
    await flush();
    expect(r.plays(), 'nothing asked').toBe(0);
    expect(constructed, 'no context made').toBe(0);
    s.dispose();
  });
});

// ---- LANE AUD mends (R1849; the second patch) ----------------------------------------------------------------------------
const VOICE = () => (_c: UiCue) => ({ left: new Float32Array([1]), right: new Float32Array([1]), sampleRate: 48_000 });
describe('AUDIO-CONSTRUCT-GATE mend (1): the forge\'s sound previews (forge/previewAssets.ts)', () => {
  /** A preview's game that plays a name only on a running output, as `GameAudio.play` (false while locked). */
  const fakeGame = (out: TimedAudioOut, heard: string[]): PreviewGame => ({
    setVolume() {}, setData() {}, setLoops() {},
    play: (name: string) => { if (out.state !== 'running') return false; heard.push(name); return true; },
  } as unknown as PreviewGame);
  const DATA = { data: {} as never, loops: [] };
  it('on desktop Chromium with the device answering: the preview waits for the gate\'s answer, then plays (not "would not play")', async () => {
    const r = use(rig());
    const heard: string[] = [];
    const pending = playPreview(DATA, ['AMB_WIND'], {}, { game: (out) => fakeGame(out, heard) });
    await flush();
    expect(heard, 'nothing before the answer').toEqual([]);
    r.answer(); await flush();
    const h = await pending;
    expect(h.played).toBe(1);
    expect(heard).toEqual(['AMB_WIND']);
    expect(constructed).toBe(1);
    h.stop();
  });
  it('a second press while the first waits: each plays on the answer, none is lost', async () => {
    const r = use(rig());
    const heard: string[] = [];
    const a = playPreview(DATA, ['ONE'], {}, { game: (out) => fakeGame(out, heard) });
    const b = playPreview(DATA, ['TWO'], {}, { game: (out) => fakeGame(out, heard) });
    await flush();
    r.answer(); await flush();
    const [ha, hb] = [await a, await b];
    expect([ha.played, hb.played]).toEqual([1, 1]);
    ha.stop(); hb.stop();
  });
  it('off desktop Chromium (the gate inactive): played in the same call, as before', async () => {
    use(rig({ active: false }));
    const heard: string[] = [];
    const h = await playPreview(DATA, ['AMB_WIND'], {}, { game: (out) => fakeGame(out, heard) });
    expect(h.played).toBe(1);
    h.stop();
  });
});

describe('AUDIO-CONSTRUCT-GATE mend (2): the launcher\'s "no context before the disc\'s voices" acts only where the gate acts', () => {
  it('iPhone / Safari (the gate inactive): the first tap makes the context inside the tap, disc or none, as before', async () => {
    use(rig({ active: false }));
    (window as unknown as { AudioContext: unknown }).AudioContext = Ctx;
    const s = liveUiSounds(window, document, { read: async () => ({ files: FILES }), voices: VOICE });
    window.dispatchEvent(new Event('touchend'));
    expect(constructed, 'made in the tap, synchronously').toBe(1);
    s.dispose();
  });
  it('the gate inactive and the sounds off: made in the tap, as before (the rule is the gate\'s)', async () => {
    use(rig({ active: false }));
    (window as unknown as { AudioContext: unknown }).AudioContext = Ctx;
    pageSettings.set(CONSOLE_KEYS.sounds, '0');
    const s = liveUiSounds(window, document, { read: async () => ({ files: FILES }), voices: VOICE });
    window.dispatchEvent(new Event('click'));
    expect(constructed).toBe(1);
    s.dispose();
  });
});

describe('AUDIO-CONSTRUCT-GATE mend (3): the launcher closed while the ask is out stays closed', () => {
  it('a gesture asks; the launcher is disposed; the answer comes: no context is made', async () => {
    const r = use(rig());
    (window as unknown as { AudioContext: unknown }).AudioContext = Ctx;
    insertDisc();
    const s = liveUiSounds(window, document, { read: async () => ({ files: FILES }), voices: VOICE });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    window.dispatchEvent(new Event('click'));
    await flush();
    expect(r.plays()).toBe(1);
    s.dispose();
    r.answer(); await flush();
    expect(constructed, 'nothing made after the close').toBe(0);
  });
});

// ---- LANE AUD mends, round 2 (R1856; the third patch) --------------------------------------------------------------------
describe('AUDIO-CONSTRUCT-GATE mend (4): the first click\'s cue (the base played it; the context ran at the click)', () => {
  /** uiSounds over a context that is not there yet ("not yet") until `give`, on a clock the test moves. */
  const held = (hold: boolean) => {
    let t = 1000, ctx: AudioContext | undefined;
    const s = uiSounds({
      context: () => ctx, holdCue: () => hold, voice: () => ({ left: new Float32Array([1]), right: new Float32Array([1]), sampleRate: 48_000 }),
      enabled: () => true, volume: () => 1, hidden: () => false, now: () => t,
    });
    return { s, tick: (ms: number) => { t += ms; }, give: () => { ctx = new Ctx() as unknown as AudioContext; } };
  };
  it('where the gate acts: the last cue asked with no context plays ONCE when the context comes within the bound', async () => {
    const h = held(true);
    await h.s.unlock();                                   // the gesture: no context yet
    expect(h.s.play('move')).toBe(false);
    h.s.play('confirm');                                   // the last asked is the one kept
    h.tick(UI_SOUND_FIRST_CUE_HOLD_MS_ADAPTATION - 50);
    h.give(); await h.s.unlock(); await flush();          // the gate's answer
    expect(starts).toBe(1);
    await h.s.unlock(); await flush();
    expect(starts, 'once').toBe(1);
  });
  it('older than the bound: dropped', async () => {
    const h = held(true);
    await h.s.unlock();
    h.s.play('confirm');
    h.tick(UI_SOUND_FIRST_CUE_HOLD_MS_ADAPTATION + 1);
    h.give(); await h.s.unlock(); await flush();
    expect(starts).toBe(0);
  });
  it('where the gate does not act: nothing is kept (as before)', async () => {
    const h = held(false);
    await h.s.unlock();
    h.s.play('confirm');
    h.give(); await h.s.unlock(); await flush();
    expect(starts).toBe(0);
  });
  it('the launcher: a click and its cue while the device answers -- the cue sounds once the answer makes the context', async () => {
    const r = use(rig());
    (window as unknown as { AudioContext: unknown }).AudioContext = Ctx;
    insertDisc();
    const s = liveUiSounds(window, document, { read: async () => ({ files: FILES }), voices: VOICE });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    window.dispatchEvent(new Event('click'));
    s.cue.selection();                                    // the page's own handler, in the same click
    r.answer(); await flush();
    expect(constructed).toBe(1);
    expect(starts).toBe(1);
    s.dispose();
  });
});

describe('AUDIO-CONSTRUCT-GATE mend (5): a forge preview given up while it waits is never started', () => {
  it('the page\'s own turn checked after the wait and before the play: given up, nothing plays and the output is let go', async () => {
    const r = use(rig());
    const heard: string[] = [];
    let live = true;
    const game = (out: TimedAudioOut): PreviewGame => ({ setVolume() {}, setData() {}, setLoops() {}, play: (n: string) => { if (out.state !== 'running') return false; heard.push(n); return true; } } as unknown as PreviewGame);
    const pending = playPreview({ data: {} as never, loops: [] }, ['AMB_WIND'], { live: () => live }, { game });
    await flush();
    live = false;                                         // another press, or Stop, while it waits
    r.answer(); await flush();
    const h = await pending;
    expect(h.played).toBe(0);
    expect(heard).toEqual([]);
  });
});

// ---- (7): the source pin ------------------------------------------------------------------------------------------------
describe('AUDIO-CONSTRUCT-GATE (7): no AudioContext constructor, webkitAudioContext or setSinkId in src outside the gate', () => {
  it('every .ts under src', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
    const files: string[] = [];
    const walk = (d: string): void => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.ts$/.test(n)) files.push(p); } };
    walk(root);
    const bad: string[] = [];
    for (const f of files) {
      if (relative(root, f).replace(/\\/g, '/') === 'audioGate.ts') continue;
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
      if (/new\s+(?:window\.|globalThis\.)?(?:webkit)?AudioContext\b|webkitAudioContext|setSinkId/.test(code)) bad.push(relative(root, f));
    }
    expect(bad).toEqual([]);
  });
});

describe('AUDIO-CONSTRUCT-GATE: the zombies pack makes its context late, through the gate (a source test: the pack needs a GLTF)', () => {
  it('zombies/assets.ts: no context as the pack loads; the first sound wanted asks the gate', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/zombies/assets.ts'), 'utf8');
    expect(src).toContain('let context: AudioContext | null = null;');
    expect(src).toMatch(/const contextNow = \(\): AudioContext \| null => \{\s*if \(!context && canHear\) context = audioGate\.newContext\(\);/);
    expect(src).toMatch(/const bufferFor = [^\n]*\n\s*const context = contextNow\(\);/);
  });
});
