import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import { initWasm, Resvg, type ResvgRenderOptions } from '@resvg/resvg-wasm';

/**
 * The card renderer (LINK-5, moved here from `lobbyPreview.ts` by CRT) and its worker thread. CRT (product track, an
 * adaptation; b0's live audit 2026-11-11: central's event loop stalled 0.5-1.3 s in 83% of minutes since v0.4.18, at the
 * LIVE cards' renders; an emergency addition to v0.4.19 on the main controller's word): resvg-wasm's render is
 * synchronous -- some 0.2-0.3 s for a card with a photo on a desktop, 0.5-0.9 s on central's box -- so it runs here, on a
 * thread of its own, never on the thread that serves the lobby, the logins and the hosts' control links.
 *
 * - **As a worker** (`lobbyPreview.ts` `cardRenderer` starts it with `workerData` `{ s2uCardRender: true }`): one job at a
 *   time, `{ id, svg }`, answered `{ id, ok: true, png }` (the PNG's bytes, transferred) or `{ id, ok: false, error }`
 *   (the render's own message: an SVG resvg refuses). The mark, not `isMainThread`: this module is also imported on a
 *   worker thread that is not this one (a test runner's), where it must stay a library.
 * - **As a library** (`renderPngHere`): the same render on the calling thread -- the fallback where no worker file is found
 *   or the worker has died (`lobbyPreview.ts`).
 *
 * Written in erasable TypeScript only, importing packages and Node's own modules only, so Node's type stripping loads it
 * as a worker in development and the tests; the deploy bundles it beside `server.mjs` as `renderWorker.mjs` (`deploy/
 * Dockerfile`, `deploy/central/stage.sh`, `deploy/nightly.sh`), where the release's `resvg.wasm`, `fonts/` and
 * `node_modules/wawoff2` sit beside it as they sit beside `server.mjs`.
 *
 * LINK-5: an SVG card (`lobbyCard.ts`) rendered to PNG by resvg, with the design system's OFL faces (`shared/fonts`:
 * Oswald, Saira Condensed italic 800, JetBrains Mono). resvg wants sfnt, so the woff2 files are decompressed once. Fonts
 * are found beside a source tree (`shared/fonts`), beside a release bundle (`server/fonts`), under a nightly site
 * (`../site/fonts`), or `LOBBY_FONTS`. The `.wasm` is read from `LOBBY_RESVG_WASM`, beside the bundle (`resvg.wasm`, as the
 * release scripts copy it), or the package itself (a source tree). `wawoff2/decompress` stays outside the bundle (its
 * Emscripten loader reads `__dirname`) and is copied beside it.
 */

const require = createRequire(import.meta.url);

const FILES = [
  'oswald-normal-variable-latin.woff2',
  'saira-italic-800-latin.woff2',
  'jetbrains-mono-normal-variable-latin.woff2',
] as const;

/** An adaptation: the static Oswald 700 face, loaded when a font directory holds it (resvg draws the variable face at 400 only). */
const OSWALD_700_FILE_ADAPTATION = 'oswald-normal-700-latin.woff2';

function fontDirs(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const env = process.env['LOBBY_FONTS'];
  return [
    env,
    join(here, 'fonts'),
    join(here, '../../../../shared/fonts'),
    join(here, '../site/fonts'),
    join(here, '../../site/fonts'),
  ].filter((p): p is string => !!p && existsSync(p));
}

/** The renderer's `.wasm`: the operator's path, the release's copy beside the bundle, else the package's own. */
export function resvgWasmPath(): string {
  const env = process.env['LOBBY_RESVG_WASM'];
  if (env && existsSync(env)) return env;
  const beside = join(dirname(fileURLToPath(import.meta.url)), 'resvg.wasm');
  if (existsSync(beside)) return beside;
  return require.resolve('@resvg/resvg-wasm/index_bg.wasm');
}

// Kept, failed or not: resvg-wasm allows one `initWasm` per module instance -- one a thread -- and marks itself initialised
// before the load (its `index.mjs`), so a failed start (a corrupt `resvg.wasm`) cannot be retried on that thread -- every
// render there fails, the rest of the server is unaffected, and the restart retries (the takeover's review, F6).
let wasmPromise: Promise<void> | null = null;

function ready(): Promise<void> {
  return wasmPromise ??= initWasm(readFileSync(resvgWasmPath()));
}

let fontsPromise: Promise<Uint8Array[]> | null = null;

/** The decompressed faces, or none when the directory is not beside this process. */
export function loadLobbyFonts(): Promise<Uint8Array[]> {
  return fontsPromise ??= (async () => {
    const dir = fontDirs().find((d) => FILES.every((f) => existsSync(join(d, f))));
    if (!dir) return [];
    const decompress = require('wawoff2/decompress') as (buf: Buffer) => Promise<Uint8Array>;
    // A copy: the result is a view onto wawoff2's heap, overwritten by the next call.
    const sfnt = async (path: string): Promise<Uint8Array> => new Uint8Array(await decompress(readFileSync(path)));
    const out: Uint8Array[] = [];
    for (const file of FILES) out.push(await sfnt(join(dir, file)));
    const bold = [dir, ...fontDirs()].map((d) => join(d, OSWALD_700_FILE_ADAPTATION)).find((p) => existsSync(p));
    if (bold) out.push(await sfnt(bold));
    return out;
  })();
}

/** How many OFL faces the next render will use. Tests refuse a zero when the repo's `shared/fonts` is present. */
export async function lobbyFontCount(): Promise<number> {
  return (await loadLobbyFonts()).length;
}

/**
 * PNG bytes at the SVG's own size (no fit), drawn on the calling thread. `fonts` empty: no text drawn (the wasm build has
 * no system faces), still the right dimensions. Central calls `lobbyPreview.ts` `renderLobbyPng`, which draws here only
 * as its fallback.
 */
export async function renderPngHere(svg: string): Promise<Buffer> {
  await ready();
  const fonts = await loadLobbyFonts();
  const options: ResvgRenderOptions = {
    font: {
      fontBuffers: fonts,
      defaultFontFamily: 'Oswald',
    },
  };
  const resvg = new Resvg(svg, options);
  try {
    return Buffer.from(resvg.render().asPng());
  } finally {
    resvg.free();
  }
}

/**
 * LCM batch 1 (C-2's review, finding 2), moved by CRT's merge: the renderer's one-time start on this thread -- resvg's wasm
 * (`ready`) and the faces' decompression (`loadLobbyFonts`), the same promises a render awaits. On the worker it answers
 * a warm job (`lobbyPreview.ts` `warmCardRenderer`); on central's own thread it runs only where the cards are drawn
 * there (no worker file, or a worker gone).
 */
export async function warmHere(): Promise<void> {
  await ready();
  await loadLobbyFonts();
}

/** The mark `cardRenderer` starts this module's worker with: only then does it take jobs. */
export const RENDER_WORKER_MARK = 's2uCardRender';

/** A render (`svg`), or the warm-up (`warm`: the wasm and the faces started, answered with no PNG). */
type RenderJob = { id: number; svg: string } | { id: number; warm: true };

const port = parentPort;
if (port && (workerData as Record<string, unknown> | null)?.[RENDER_WORKER_MARK] === true) {
  port.on('message', (job: RenderJob) => {
    void (async () => {
      try {
        if ('warm' in job) {
          await warmHere();
          port.postMessage({ id: job.id, ok: true });
          return;
        }
        const png = await renderPngHere(job.svg);
        const bytes = new Uint8Array(png.byteLength);       // its own buffer, so it can be transferred, not copied
        bytes.set(png);
        port.postMessage({ id: job.id, ok: true, png: bytes }, [bytes.buffer]);
      } catch (e) {
        port.postMessage({ id: job.id, ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    })();
  });
}
