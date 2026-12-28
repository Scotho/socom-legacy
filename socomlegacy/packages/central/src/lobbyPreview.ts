/**
 * LINK-5: an SVG card (`lobbyCard.ts`) rendered to PNG by resvg, with the design system's OFL faces (`shared/fonts`:
 * Oswald, Saira Condensed italic 800, JetBrains Mono). resvg wants sfnt, so the woff2 files are decompressed once.
 * Host-agnostic: no request, no lobby. Fonts are found beside a source tree (`shared/fonts`), beside a release bundle
 * (`server/fonts`), under a nightly site (`../site/fonts`), or `LOBBY_FONTS`.
 *
 * The takeover (OT.R69, the merge controller's call on the dependency): `@resvg/resvg-wasm`, not the native
 * `@resvg/resvg-js` -- one platform-free package, so a bundle built on any host renders on the box with no per-platform
 * install. Its JS is in the bundle; its `.wasm` is read from `LOBBY_RESVG_WASM`, beside the bundle (`resvg.wasm`, as the
 * release scripts copy it), or the package itself (a source tree). `wawoff2/decompress` stays outside the bundle (its
 * Emscripten loader reads `__dirname`) and is copied beside it.
 *
 * LCM-1 (product track, an adaptation): the cards embed images (medals, the wordmark, map shots) as `<image
 * href="data:...">`, which resvg decodes itself (PNG and JPEG; `test/cards.test.ts` renders one); nothing is read from
 * a path. Two font findings, measured 2026-11-08 (`cards.test.ts`, "Oswald 700 differs from 400"): (1) `wawoff2`'s
 * `decompress` hands back a view onto its Emscripten heap, which the next call overwrites, so each face is copied out
 * before the next is decompressed -- before, only the last face (JetBrains Mono) reached resvg intact and every Oswald
 * and Saira text fell back to it; (2) resvg-wasm draws the variable Oswald at its default instance only (400 at every
 * weight), so a static Oswald 700 (OFL, the same family: fontsource's latin 700 file, `@fontsource/oswald@5.3.0`) is
 * loaded beside the three faces when any font directory holds it -- the lobby card's map name is Oswald 700. Without
 * it a card still renders, its 700 text at 400.
 *
 * CRT (product track, an adaptation; b0's live audit 2026-11-11: central stalled 0.5-1.3 s in 83% of minutes since
 * v0.4.18, at the LIVE cards' renders; an emergency addition to v0.4.19, the main controller 2f's "GO on option A"): the
 * render itself is `renderWorker.ts`'s, and it runs on a worker thread, as the password hash (`passwordHash.ts`) and the
 * store's writes (`serviceStore.ts`) do -- a card is never drawn on the thread that serves the lobby, the logins and the
 * hosts' control links while its worker lives:
 *
 * - **Where**: `renderWorker.mjs` beside the deploy's bundle, else `renderWorker.ts` beside this module (development and
 *   the tests, loaded by Node's type stripping); one thread, one render at a time (the card routes' render budget,
 *   `cards/renderBudget.ts`, admits one uncached render at a time anyway). Where no worker file is found the card is drawn
 *   on the calling thread as before CRT, and `main.ts` warns at start (`renderWorkerPath`); a release refuses a bundle
 *   without it (`deploy/central/stage.sh`).
 * - **A crash**: a worker that dies (an error, an exit) is logged by its error class only, its render is drawn on the
 *   calling thread, and the next render starts a new worker, up to RENDER_WORKER_RESTARTS in RENDER_WORKER_BACKOFF_MS;
 *   past them every render is drawn on the calling thread until the window has passed since the first crash in it.
 * - **A refused SVG** (resvg's own error) is the render's failure, thrown to the caller as before -- not a crash, and not
 *   drawn again here.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { RENDER_WORKER_MARK, renderPngHere, warmHere } from './renderWorker';

export { lobbyFontCount, loadLobbyFonts, resvgWasmPath } from './renderWorker';

/** CRT: an adaptation -- worker starts allowed in RENDER_WORKER_BACKOFF_MS after crashes (as the hash's, `HASH_WORKER_RESTARTS`). */
export const RENDER_WORKER_RESTARTS = 3;
/** CRT: the window RENDER_WORKER_RESTARTS counts crashes in, and the backoff past it: a minute. */
export const RENDER_WORKER_BACKOFF_MS = 60_000;
/**
 * CRT, its review's F3: an adaptation -- the longest a render may take on the worker. Past it the render is refused (the
 * caller's failure: its card route answers 500 and frees the render budget) and never drawn on the calling thread, which
 * a render that hangs the worker would hang too; the worker is ended (a crash, counted in RENDER_WORKER_RESTARTS) and the
 * next render starts a new one. 10 s: some ten times the slowest card render seen on central's box (~0.9 s).
 */
export const RENDER_WORKER_TIMEOUT_MS_ADAPTATION = 10_000;

/**
 * The worker's file: `renderWorker.mjs` beside the deploy's bundle, else `renderWorker.ts` beside this module (development
 * and the tests); null when neither is there.
 */
export function renderWorkerPath(): string | null {
  for (const name of ['./renderWorker.mjs', './renderWorker.ts']) {
    const path = fileURLToPath(new URL(name, import.meta.url));
    if (existsSync(path)) return path;
  }
  return null;
}

type RenderLog = (entry: Record<string, unknown>) => void;
/** Where the shared renderer logs a crash: `main.ts` hands its logger (`setRenderLog`); by default, one JSON line. */
let sharedLog: RenderLog = (entry) => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
/** The logger the shared renderer reports a crash to (`main.ts`'s). */
export function setRenderLog(log: RenderLog): void { sharedLog = log; }

/** The worker is gone under a job (its render is drawn on the calling thread), as against the render's own failure. */
class RenderWorkerDown extends Error {}

interface Pending { ok: (png: Buffer) => void; fail: (e: Error) => void; timer: ReturnType<typeof setTimeout> }

/**
 * One worker thread taking renders in order; it holds the process open only while a render is in flight. A crash fails
 * its renders with `RenderWorkerDown` and is logged by its error class only, never an SVG; the next render starts a new
 * worker, up to RENDER_WORKER_RESTARTS in RENDER_WORKER_BACKOFF_MS.
 */
class RenderThread {
  private worker: Worker | null = null;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private crashes: number[] = [];
  private started = 0;

  constructor(
    private readonly path: string,
    private readonly log: () => RenderLog,
    private readonly timeoutMs: number = RENDER_WORKER_TIMEOUT_MS_ADAPTATION,
    private readonly now: () => number = Date.now,
  ) {}

  /** Workers started after the first (each after a crash). */
  get restarts(): number { return Math.max(0, this.started - 1); }

  /** Whether a render may go to this thread: a live worker, or a start the crash cap still allows. */
  usable(): boolean {
    if (this.worker) return true;
    const now = this.now();
    this.crashes = this.crashes.filter((t) => now - t < RENDER_WORKER_BACKOFF_MS);
    return this.crashes.length < RENDER_WORKER_RESTARTS;
  }

  /** A render of `svg`, or with null the warm-up (answered with an empty buffer). */
  run(svg: string | null): Promise<Buffer> {
    let w: Worker;
    try {
      w = this.start();
    } catch (e) {
      this.crashed(e instanceof Error ? e.constructor.name : typeof e, null);
      return Promise.reject(new RenderWorkerDown('render worker did not start'));
    }
    const id = this.nextId++;
    return new Promise((ok, fail) => {
      // RENDER_WORKER_TIMEOUT_MS_ADAPTATION: refused, not drawn here; the worker ended (its exit is the crash)
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        this.log()({ level: 'error', msg: 'render timed out', ms: this.timeoutMs });
        fail(new Error(`render timed out after ${this.timeoutMs} ms`));
        void w.terminate();
      }, this.timeoutMs);
      timer.unref();
      this.pending.set(id, { ok, fail, timer });
      w.ref();
      w.postMessage(svg === null ? { id, warm: true } : { id, svg });
    });
  }

  /** Terminates the live worker, as a crash would end it (tests). */
  async kill(): Promise<void> {
    if (this.worker) await this.worker.terminate();
  }

  private crashed(error: string, code: number | null): void {
    this.crashes.push(this.now());
    this.log()({ level: 'error', msg: 'render worker crashed', error, ...(code === null ? {} : { code }), restarts: this.restarts });
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(this.path, { workerData: { [RENDER_WORKER_MARK]: true } });
    this.started++;
    w.unref();
    w.on('message', (m: { id: number; ok: boolean; png?: Uint8Array; error?: string }) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (this.pending.size === 0) w.unref();
      if (m.ok) p.ok(m.png ? Buffer.from(m.png.buffer, m.png.byteOffset, m.png.byteLength) : Buffer.alloc(0));
      else p.fail(new Error(m.error ?? 'render failed'));
    });
    let down = false;
    const end = (error: string, code: number | null): void => {
      if (down) return;                                          // an error is followed by its exit: one crash
      down = true;
      if (this.worker === w) this.worker = null;
      this.crashed(error, code);
      const e = new RenderWorkerDown('render worker down');
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.fail(e); }
      this.pending.clear();
    };
    w.on('error', (e: Error) => end(e.constructor.name, null));
    w.on('exit', (code) => end('exit', code));
    this.worker = w;
    return w;
  }
}

/** What a renderer has done (tests): renders on its worker, renders on the calling thread, workers restarted. */
export interface RendererStats { worker: number; inline: number; restarts: number }

/** A card renderer: on its worker thread when `workerPath` names one (by default `renderWorkerPath()`), else here. */
export interface CardRenderer {
  render(svg: string): Promise<Buffer>;
  /** The renderer's one-time start (`warmCardRenderer`): one promise however often asked. */
  warm(): Promise<void>;
  /** Where the warm-up ran (`worker`, or `here` on the calling thread), once it has settled; null before. */
  warmedOn(): 'worker' | 'here' | null;
  stats(): RendererStats;
  /** Ends its worker as a crash would (tests). */
  killWorker(): Promise<void>;
}

/**
 * CRT: a renderer over its own worker thread (`workerPath`, by default the file beside this module; null: none), drawing
 * on the calling thread when there is none, when its worker dies under a render, or while a crashed worker waits out its
 * backoff. `log` takes the crash lines (by default the logger `main.ts` hands `setRenderLog`).
 */
export function cardRenderer(o: { workerPath?: string | null; log?: RenderLog; timeoutMs?: number } = {}): CardRenderer {
  const path = o.workerPath === undefined ? renderWorkerPath() : o.workerPath;
  const thread = path === null ? null : new RenderThread(path, () => o.log ?? sharedLog, o.timeoutMs);
  const counts = { worker: 0, inline: 0 };
  let warming: Promise<void> | null = null;
  let warmedOn: 'worker' | 'here' | null = null;
  return {
    warm() {
      return warming ??= (async () => {
        if (thread?.usable()) {
          try {
            await thread.run(null);
            warmedOn = 'worker';
            return;
          } catch (e) {
            if (!(e instanceof RenderWorkerDown)) { warmedOn = 'worker'; throw e; }   // timed out: settled, failed
            // the worker died under the warm-up: the cards will be drawn here, so this thread is warmed
          }
        }
        try { await warmHere(); } finally { warmedOn = 'here'; }
      })();
    },
    warmedOn: () => warmedOn,
    async render(svg) {
      if (thread?.usable()) {
        try {
          const png = await thread.run(svg);
          counts.worker++;
          return png;
        } catch (e) {
          if (!(e instanceof RenderWorkerDown)) throw e;         // the SVG refused: the caller's failure, as before
          // the worker died under this render (logged by the thread): drawn here
        }
      }
      counts.inline++;
      return renderPngHere(svg);
    },
    stats: () => ({ ...counts, restarts: thread?.restarts ?? 0 }),
    killWorker: async () => { await thread?.kill(); await new Promise((r) => setImmediate(r)); },
  };
}

let shared: CardRenderer | null = null;

/** PNG bytes at the SVG's own size (no fit): the process's one renderer, on its worker thread (CRT). */
export function renderLobbyPng(svg: string): Promise<Buffer> {
  return (shared ??= cardRenderer()).render(svg);
}

/**
 * LCM batch 1 (C-2's review, finding 2; an adaptation, product track): the renderer's one-time start -- resvg's wasm and
 * the faces' decompression -- run once at central's start, so the first card after a restart does not wait on them inside
 * the render budget's charge (`cards/renderBudget.ts`). CRT's merge: the process's renderer warms where its cards are
 * drawn -- its worker thread (a warm job, under RENDER_WORKER_TIMEOUT_MS_ADAPTATION; the worker started now), or this
 * thread where there is no worker file or the worker dies under it. `main.ts` calls it at the start, not awaited before
 * the listen, and logs a failure; one promise however often asked.
 */
export function warmCardRenderer(): Promise<void> {
  return (shared ??= cardRenderer()).warm();
}

/** LCM batch 1: whether the process's renderer has finished its warm-up (done or failed), wherever it ran. */
export function cardRendererSettled(): boolean {
  return shared?.warmedOn() != null;
}
