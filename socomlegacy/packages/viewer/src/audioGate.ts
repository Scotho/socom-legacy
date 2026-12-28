/**
 * AUDIO-CONSTRUCT-GATE (LATER 2388, LANE AUD; PRODUCT track, a browser adaptation with no original; it never changes
 * which sound plays or when the game asks for one): the ONE place a page makes an `AudioContext`.
 *
 * THE FAULT (measured on a Shadow PC, AUDIO-FREEZE-r0441-n0369, a rendered browser run): with the browser's audio
 * service not answering, `new AudioContext()` never returns and the page's one thread freezes for good (4 of 4); the
 * same held service lets an `<audio>` element's `play()` return at once and leaves its promise pending until the device
 * answers (10 of 10; healthy, it resolves in about 15 ms). `enumerateDevices()` answers while held and does not see the
 * fault; a `sinkId: 'none'` context returns but its `setSinkId('')` freezes (AUD-QUESTIONS-r0441-n0369). So the gate
 * asks the device with a silent element first, and makes a context only once that element's `play()` has answered.
 *
 * WHERE IT ACTS (`AUDIO_GATE_SCOPE_OWNER`, the owner's answer "Chrome-family desktop only"): only in a Chromium browser
 * on a desktop (`desktopChromium`). Everywhere else -- Firefox, Safari, phones and tablets, the Xbox's Edge and host app,
 * any unnamed browser, a page without client hints (a plain-http LAN address has none) -- `make` calls the constructor
 * at once, synchronously, in the caller's own call, as before: no probe, no silent element, no line.
 *
 * THE RULES (desktop Chromium):
 * 1. `ask()` plays the one silent element: one element and one pending promise for the page, never a second while one
 *    is pending. Asked at page start (where the page already has an activation it answers at once) and at each gesture.
 * 2. Answered (resolved): contexts may be made; every waiting site is told (`onGrant`), once.
 * 3. Pending past `AUDIO_GATE_LINE_MS_ADAPTATION`: still no context; the bound only shows the player's line
 *    (`AUDIO_GATE_LINE`), never grants. When the same promise resolves, the line goes and the waiting sites make theirs.
 * 4. Refused with NotAllowedError (no gesture yet): says nothing of the device -- back to unasked; asked again at the
 *    next gesture (or the next `make`).
 * 5. No `Audio` at all, or NotSupportedError: contexts made as before (the node tests stay synchronous).
 * 6. The element is NOT muted and NOT at volume 0: zero samples at full volume, from a `blob:` address (the page's
 *    report-only policy allows media from 'self' and blob: only).
 * 7. No `setSinkId` anywhere, no 'none' context.
 * 8. Before each NEW context, asked again -- unless a context the gate made is running now.
 */

/** The owner's answer (relayed by seat-shadow, LANE AUD's brief §0): the gate is active in Chromium on a desktop only. */
export const AUDIO_GATE_SCOPE_OWNER = 'Chrome-family desktop only' as const;
/** How long a pending ask waits before the player's line shows. NOT MEASURED (the brief: "2 s suggested"); it never grants. */
export const AUDIO_GATE_LINE_MS_ADAPTATION = 2000;
/** The player's line while the device does not answer (the brief §5): no dialog, nothing blocked. */
export const AUDIO_GATE_LINE = "No sound yet: this device's audio is not answering. It will start by itself." as const;
/** The silent element's length: 0.2 s of zero samples (the length measured in AUD-QUESTIONS). */
export const AUDIO_GATE_SILENCE_SECONDS = 0.2;

/** The navigator's parts the scope reads. */
export interface GateNavigator {
  userAgent?: string;
  userAgentData?: { brands?: readonly { brand: string }[]; mobile?: boolean; platform?: string };
}

const DESKTOP_PLATFORMS: readonly string[] = ['Windows', 'macOS', 'Linux', 'Chrome OS'];

/**
 * Whether the gate acts on this browser: client hints present, a brand "Chromium", not mobile, a desktop platform
 * (Windows, macOS, Linux, Chrome OS), and no "Xbox" in the user-agent string; `hostApp` (the Xbox host app's own flag,
 * where the page has one) true is a NO. Anything missing, or a hint that throws, is a NO. What the Xbox's Edge and the
 * host app answer is NOT KNOWN (never tried), hence the separate "Xbox" test.
 */
export function desktopChromium(nav: GateNavigator | undefined | null, hostApp = false): boolean {
  try {
    if (hostApp || !nav) return false;
    if (/xbox/i.test(nav.userAgent ?? '')) return false;
    const h = nav.userAgentData;
    if (!h || !Array.isArray(h.brands) || h.mobile !== false || typeof h.platform !== 'string') return false;
    if (!h.brands.some((b) => b && b.brand === 'Chromium')) return false;
    return DESKTOP_PLATFORMS.includes(h.platform);
  } catch { return false; }
}

/** The silent element as the gate uses it. */
export interface GateElement { play(): Promise<void> | void; }
/** What the gate is built on (the page's own by default; a test's fakes). */
export interface AudioGateDeps {
  /** Whether the gate acts here (`desktopChromium` on the page's navigator by default). */
  active?: () => boolean;
  /** Makes the one silent element; null where the page has no `Audio` (rule 5). */
  element?: () => GateElement | null;
  setTimeout?: (run: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
  /** Shows (a string) or clears (null) the player's line (a small notice on the page by default). */
  line?: (text: string | null) => void;
  /** The bound before the line, ms (`AUDIO_GATE_LINE_MS_ADAPTATION`). */
  lineMs?: number;
}

export type GateState = 'unasked' | 'pending' | 'granted' | 'open';

/** A WAV of `seconds` of zero samples (8 kHz, mono, 8-bit: 128 is silence). */
export function silentWav(seconds = AUDIO_GATE_SILENCE_SECONDS): Uint8Array {
  const n = Math.max(1, Math.round(8000 * seconds)), out = new Uint8Array(44 + n), v = new DataView(out.buffer);
  const s = (o: number, t: string): void => { for (let i = 0; i < t.length; i++) out[o + i] = t.charCodeAt(i); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  s(36, 'data'); v.setUint32(40, n, true); out.fill(128, 44);
  return out;
}

const pageElement = (): GateElement | null => {
  const g = globalThis as { Audio?: new (src?: string) => HTMLAudioElement; Blob?: typeof Blob; URL?: typeof URL };
  if (typeof g.Audio !== 'function' || typeof g.Blob !== 'function' || typeof g.URL?.createObjectURL !== 'function') return null;
  const el = new g.Audio(g.URL.createObjectURL(new g.Blob([silentWav() as unknown as BlobPart], { type: 'audio/wav' })));
  el.muted = false; el.volume = 1;                     // rule 6: zero samples at full volume, never muted
  return el;
};

const pageLine = (text: string | null): void => {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc?.body) return;
  let el = doc.getElementById('s2u-audio-gate-line');
  if (text === null) { el?.remove(); return; }
  if (!el) {
    el = doc.createElement('div');
    el.id = 's2u-audio-gate-line';
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:2147483000;padding:6px 12px;'
      + 'background:rgba(0,0,0,.72);color:#e8e8e8;font:13px/1.3 sans-serif;border-radius:4px;pointer-events:none;';
    doc.body.appendChild(el);
  }
  el.textContent = text;
};

const isNamed = (e: unknown, name: string): boolean => !!e && typeof e === 'object' && (e as { name?: unknown }).name === name;

export class AudioGate {
  private state_: GateState = 'unasked';
  private readonly waiting = new Set<() => void>();
  private element_: GateElement | null | undefined = undefined;   // undefined: not made yet; null: no Audio
  private lineTimer: unknown = null;
  private lineShown = false;
  private active_: boolean | null = null;
  private readonly made: { state?: string }[] = [];
  /** Plays of the silent element (a test reads it). */
  plays = 0;
  /** Constructors run through `make` (a test reads it). */
  constructed = 0;

  constructor(private readonly d: AudioGateDeps = {}) {}

  /** Whether the gate acts on this page: answered once, then kept. */
  active(): boolean {
    if (this.active_ === null) {
      try { this.active_ = this.d.active ? this.d.active() : desktopChromium((globalThis as { navigator?: GateNavigator }).navigator); } catch { this.active_ = false; }
    }
    return this.active_;
  }
  state(): GateState { return this.state_; }
  /** The player's line now, or null. */
  line(): string | null { return this.lineShown ? AUDIO_GATE_LINE : null; }

  /** Rule 8: a context the gate made runs now. */
  private anyRunning(): boolean {
    for (let i = this.made.length - 1; i >= 0; i--) {
      const s = this.made[i]!.state;
      if (s === 'closed') this.made.splice(i, 1);
      else if (s === 'running') return true;
    }
    return false;
  }

  /** Whether a context may be made now (always off desktop Chromium). */
  allowed(): boolean {
    if (!this.active()) return true;
    return this.state_ === 'open' || this.state_ === 'granted' || this.anyRunning();
  }

  /**
   * A context: made now, by `construct`, where allowed (off desktop Chromium always, synchronously, in the caller's own
   * call); else null, the device asked (`ask`), and `retry` -- if given -- called once when it answers (the site makes
   * its context then; `onGrant`'s unsubscribe is returned through `unsubscribe`).
   */
  make<T>(construct: () => T, retry?: () => void): T | null {
    if (this.allowed()) {
      const ctx = construct();
      this.constructed++;
      if (ctx && typeof ctx === 'object') this.made.push(ctx as { state?: string });
      if (this.state_ === 'granted') this.state_ = 'unasked';   // rule 8: the grant spent; the next new context asks again unless one runs
      return ctx;
    }
    if (retry) this.onGrant(retry);
    this.ask();
    return null;
  }

  /**
   * THE page's one way to an `AudioContext` (the source pin, `test/audioGate.test.ts`, holds every other file of `src` to
   * it): the browser's constructor (`audioContextConstructor(scope)`) run with `options` where allowed -- off desktop
   * Chromium at once, synchronously, in the caller's own call, as before; else null (waiting: asked, and `retry` called
   * once when the device answers). Null too where the page has no constructor (a site that must tell the two apart asks
   * `audioContextConstructor` first).
   */
  newContext(options?: AudioContextOptions, scope: unknown = globalThis, retry?: () => void): AudioContext | null {
    const Ctor = audioContextConstructor(scope);
    if (!Ctor) return null;
    return this.make(() => (options === undefined ? new Ctor() : new Ctor(options)), retry);
  }

  /** Called once when the device answers (or at once if a context may be made now); returns its unsubscribe. */
  onGrant(run: () => void): () => void {
    this.waiting.add(run);
    return () => { this.waiting.delete(run); };
  }

  /** Rule 1: the silent element played once; nothing while one is pending, off desktop Chromium, or once open. */
  ask(): void {
    if (!this.active() || this.state_ === 'pending' || this.state_ === 'open' || this.state_ === 'granted') return;
    if (this.element_ === undefined) { try { this.element_ = (this.d.element ?? pageElement)(); } catch { this.element_ = null; } }
    const el = this.element_;
    if (!el) { this.open(); return; }                       // rule 5: no Audio -- as before
    this.state_ = 'pending';
    this.plays++;
    let p: Promise<void> | void;
    try { p = el.play(); } catch (e) { this.settle(false, e); return; }
    this.armLine();
    Promise.resolve(p).then(() => this.settle(true, null), (e: unknown) => this.settle(false, e));
  }

  private open(): void { this.state_ = 'open'; this.grant(); }

  private settle(ok: boolean, e: unknown): void {
    if (this.state_ !== 'pending') return;
    this.disarmLine();
    if (ok) { this.state_ = 'granted'; this.grant(); return; }
    if (isNamed(e, 'NotSupportedError')) { this.open(); return; }   // rule 5: the element cannot play here -- as before
    this.state_ = 'unasked';                                        // rule 4: NotAllowedError (or another refusal): ask again later
  }

  private grant(): void {
    const runs = [...this.waiting];
    this.waiting.clear();
    for (const run of runs) { try { run(); } catch { /* a site's own failure is its own */ } }
    // An answer nobody used (no site waiting) stays granted until a context is made with it (rule 8 spends it there).
  }

  private armLine(): void {
    const set = this.d.setTimeout ?? ((run: () => void, ms: number) => globalThis.setTimeout(run, ms));
    this.lineTimer = set(() => { this.lineTimer = null; if (this.state_ === 'pending') { this.lineShown = true; (this.d.line ?? pageLine)(AUDIO_GATE_LINE); } }, this.d.lineMs ?? AUDIO_GATE_LINE_MS_ADAPTATION);
  }

  private disarmLine(): void {
    if (this.lineTimer !== null) { (this.d.clearTimeout ?? ((id: unknown) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>)))(this.lineTimer); this.lineTimer = null; }
    if (this.lineShown) { this.lineShown = false; (this.d.line ?? pageLine)(null); }
  }
}

/** A context asked while the device has not answered: thrown by a site that must say why (the microphone's talk). */
export class AudioGateWaiting extends Error {
  constructor() { super(AUDIO_GATE_LINE); this.name = 'AudioGateWaiting'; }
}

/** The page's one gate. */
export let audioGate = new AudioGate();
/** A test's own gate in place of the page's (returns the one it replaced). */
export function setAudioGate(g: AudioGate): AudioGate { const was = audioGate; audioGate = g; return was; }

/** The browser's AudioContext constructor (or webkit's), or null where there is none. */
export function audioContextConstructor(scope: unknown = globalThis): (new (options?: AudioContextOptions) => AudioContext) | null {
  const s = scope as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext } | null;
  return s?.AudioContext ?? s?.webkitAudioContext ?? null;
}
