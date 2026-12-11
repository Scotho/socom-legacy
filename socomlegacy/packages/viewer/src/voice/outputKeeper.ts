/**
 * VOICE-SOUND-LOSS (LATER 1623, v0.4.33 row 9; theory C; `VOICE_OUTPUT_KEEP_ADAPTATION`): **a browser adaptation with no
 * original** -- the console's headset had no output context to lose. Players lost all of the game's sound after using
 * the microphone until the browser closed (a Bluetooth headset, 2026-11-26; a second report 2026-11-27). One theory is
 * the page's output context (`../audio` `pageAudioOutput`, the game's one context) suspended or interrupted by the
 * device change the microphone brings and never resumed. The keeper, for a voice session's life: on
 * `navigator.mediaDevices`' `devicechange`, and on the output context's `statechange` to `suspended` or `interrupted`,
 * it asks the output to resume (through the page's own path, `resume`), and counts each for the voicediag row
 * (`./voiceDiag`). It changes nothing the game plays: it only asks a stopped context to run again.
 */
export const VOICE_OUTPUT_KEEP_ADAPTATION = "the page's output context resumed on a devicechange or a statechange to suspended / interrupted, counted" as const;

/** The output context as the keeper reads it: its state and its `statechange`. */
export interface KeptContext {
  readonly state?: string;
  addEventListener?(type: 'statechange', fn: () => void): void;
  removeEventListener?(type: 'statechange', fn: () => void): void;
}

export interface OutputKeeperDeps {
  /** The output context now, or null (no output yet). Read at each `watch`. */
  context(): KeptContext | null;
  /** Asks it to resume (the page's `resumeIfAllowed`; a test's record). */
  resume(ctx: KeptContext): void;
  /** `navigator.mediaDevices`, for its `devicechange`; null, none. */
  devices: EventTarget | null;
  /** Whether the session's talk has been pressed (the "suspended after a press" mark). */
  pressed(): boolean;
}

/** What the keeper counted, for the voicediag row. */
export interface OutputKeepCounts {
  devicechanges: number;
  /** The output's `statechange` events heard (every state). */
  statechanges: number;
  /**
   * Resumes ASKED (the review's F3): the page's path (`resumeIfAllowed`) says nothing back -- it may wait for an
   * activation or a back-off -- so whether one landed is read from `endState` and the statechanges, not counted here.
   */
  resumeAsks: number;
  /** The output was seen suspended or interrupted after the session's first press. */
  suspendedAfterPress: boolean;
  /** The output's state now: its own word, 'none' with no output. */
  endState: string;
}

const STOPPED = new Set(['suspended', 'interrupted']);

export class VoiceOutputKeeper {
  private ctx: KeptContext | null = null;
  private disposed = false;
  private devicechanges = 0;
  private statechanges = 0;
  private resumeAsks = 0;
  private suspendedAfterPress = false;
  private readonly onState = (): void => {
    if (this.disposed) return;
    this.statechanges++;
    this.keep(this.ctx);
  };
  private readonly onDevices = (): void => {
    if (this.disposed) return;
    this.devicechanges++;
    this.watch();
    this.keep(this.ctx);
  };

  constructor(private readonly d: OutputKeeperDeps) {
    d.devices?.addEventListener('devicechange', this.onDevices);
    this.watch();
  }

  /** Follows the output's context: its `statechange` listened to, moved when the context is another. Never throws. */
  watch(): void {
    if (this.disposed) return;
    let now: KeptContext | null;
    try { now = this.d.context(); } catch { now = null; }
    if (now === this.ctx) return;
    this.ctx?.removeEventListener?.('statechange', this.onState);
    this.ctx = now;
    now?.addEventListener?.('statechange', this.onState);
  }

  counts(): OutputKeepCounts {
    return {
      devicechanges: this.devicechanges, statechanges: this.statechanges, resumeAsks: this.resumeAsks,
      suspendedAfterPress: this.suspendedAfterPress, endState: this.ctx ? this.ctx.state ?? 'running' : 'none',
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.d.devices?.removeEventListener('devicechange', this.onDevices);
    this.ctx?.removeEventListener?.('statechange', this.onState);
  }

  /** A stopped context (suspended or interrupted) asked to resume, counted; a running or closed one left alone. */
  private keep(ctx: KeptContext | null): void {
    if (!ctx || !STOPPED.has(ctx.state ?? 'running')) return;
    try { if (this.d.pressed()) this.suspendedAfterPress = true; } catch { /* a read, never a fault */ }
    this.resumeAsks++;
    try { this.d.resume(ctx); } catch { /* the browser's refusal is its own to report */ }
  }
}
