/**
 * LUI-21 (LUI.R8; the owner's exception of 2026-12-09, "Grant the exception and build it"; PRODUCT track, a tool with no
 * original): renders each first-release map from straight above with an orthographic camera and writes
 * `shared/map-overheads/<map>.png`, `<map>.json` (its projection: `./mapOverheadProjection` `overheadRecord`) and the
 * folder's `manifest.json`. The pictures are game data -- drawn from the disc -- kept in git as an owner-named exception
 * like the map stills (`shared/map-overheads/README.md`).
 *
 * From `socomlegacy/`, on a box that holds the disc (never the hub):
 *   npx tsx tools/map-overheads.ts --list                       print the maps it renders (no disc needed)
 *   SOCOM_DISC=<disc> npx tsx tools/map-overheads.ts [--maps MP2,MP8] [--out <dir>] [--port 5303]
 *   SOCOM_ISO=<image> npx tsx tools/map-overheads.ts ...         (the same, from the image)
 *
 * The maps: `@s2u/ui` `FIRST_RELEASE_MAPS` (the one list CREATE GAME offers and central derives its stems from), as
 * `MP<n>` stems; `--maps` takes a subset of it. The disc: `./censusDisc` `openDisc` (`SOCOM_DISC`, or
 * `<SOCOM_PC_ROOT>/game/disc`, else `SOCOM_ISO`); with none the tool refuses plainly (exit 2) and writes nothing.
 *
 * How it draws: a browser run, so a heavy one -- it reads the host lock first where the desktop's lock script is
 * present (`SOCOM_PC_ROOT` or `./captureLock` `DEFAULT_PC_ROOT`; exit 3 unless FREE; a host without the script has no
 * lock). It starts its own Vite dev server (`packages/viewer/vite.config.ts`, `--port`, default 5303, the agents' band;
 * the owner's ports refused by `../packages/viewer/e2e/ports` `e2ePort`), opens a blank page there, answers the page's
 * disc reads (`OVERHEAD_DISC_ROUTE`) from the disc it was given, and drives `./mapOverheadScene.ts` in the page: the
 * map loaded by `loadMap`, built by `buildWorld`, the collision hull measured, the projection fitted here
 * (`fitOverhead`), drawn by `createRenderer` through `overheadCamera`, and the canvas screenshot at a device scale of 1,
 * so the PNG is the drawing buffer pixel for pixel (its size is checked against the projection's). The browser is
 * Playwright's Chromium on the e2e renderer (`S2U_E2E_RENDERER`, default SwiftShader; `PW_CHROMIUM` names another).
 * The server and the browser are ended when the run ends, whatever ends it.
 *
 * Exit codes: 0 every map written; 1 a map failed (the others are written, each failure named); 2 a bad argument or no
 * disc; 3 the host lock is held.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FIRST_RELEASE_MAPS } from '@s2u/ui';
import { e2ePort } from '../packages/viewer/e2e/ports';
import { askHostLock, DEFAULT_PC_ROOT } from './captureLock';
import { cleanError, openDisc } from './censusDisc';
import {
  fitOverhead, OVERHEAD_DISC_ROUTE, overheadRecord, type OverheadHull, type OverheadRecord,
} from './mapOverheadProjection';

const REDOTCOM = resolve(import.meta.dirname, '..');
const REPO = resolve(REDOTCOM, '..');
/** Where the pictures land by default: the folder the README names. */
export const OVERHEADS_DIR = join(REPO, 'shared', 'map-overheads');
/** OVERHEAD_PORT_DEFAULT: the render's own dev server, the first of the agents' ports (AGENTS.md, "Ports"). */
export const OVERHEAD_PORT_DEFAULT = 5303;
/**
 * OVERHEAD_MAX_BYTES_ADAPTATION: the largest picture the tool writes (4 MiB). A map stills' PNG is under 1 MiB; a
 * picture over this is refused for that map rather than put in git (the README's size policy).
 */
export const OVERHEAD_MAX_BYTES_ADAPTATION = 4 * 1024 * 1024;

/** The maps the tool renders: the first release list, as stems, in its order. */
export function overheadStems(): string[] {
  return FIRST_RELEASE_MAPS.map((n) => `MP${n}`);
}

export interface OverheadArgs { list: boolean; maps: string[]; out: string; port: number }

/** The flags; throws on anything else, a flag without its value, or a map off the list. */
export function parseOverheadArgs(argv: readonly string[]): OverheadArgs {
  const stems = overheadStems();
  const args: OverheadArgs = { list: false, maps: stems, out: OVERHEADS_DIR, port: OVERHEAD_PORT_DEFAULT };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--list') { args.list = true; continue; }
    if (a !== '--maps' && a !== '--out' && a !== '--port') throw new Error(`unknown option ${a}`);
    const v = argv[++i];
    if (v === undefined || v === '' || v.startsWith('--')) throw new Error(`${a} needs a value`);
    if (a === '--out') args.out = resolve(v);
    else if (a === '--port') args.port = e2ePort('--port', v, OVERHEAD_PORT_DEFAULT);
    else {
      const asked = v.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
      const off = asked.filter((s) => !stems.includes(s));
      if (off.length) throw new Error(`--maps: ${off.join(', ')} not on the first release list (${stems.join(', ')})`);
      args.maps = stems.filter((s) => asked.includes(s));
    }
  }
  return args;
}

/** The record the tool writes beside a picture of `map` fitted to `hull` (before the picture's bytes are known). */
export function plannedRecord(a: { map: string; mapName: string; build: string; sourceModified: boolean; hull: OverheadHull }): OverheadRecord {
  return overheadRecord({ ...a, projection: fitOverhead(a.hull) });
}

/** A record as written: two-space JSON and a final newline. */
export function recordText(r: OverheadRecord): string {
  return `${JSON.stringify(r, null, 2)}\n`;
}

/** The manifest's line for one written map. */
interface ManifestEntry { map: string; mapName: string; image: string; metadata: string; bytes: number; sha256: string; build: string }

function manifestText(entries: readonly ManifestEntry[]): string {
  const order = overheadStems();
  const sorted = [...entries].sort((a, b) => order.indexOf(a.map) - order.indexOf(b.map));
  return `${JSON.stringify({
    purpose: 'Overhead pictures of the first release maps for the launcher match report kill map (LUI-21, LUI.R8)',
    tool: 'socomlegacy/tools/map-overheads.ts',
    maps: sorted,
  }, null, 2)}\n`;
}

/** The entries an earlier run wrote, kept for the maps this run does not render. */
function readManifest(dir: string): ManifestEntry[] {
  const path = join(dir, 'manifest.json');
  if (!existsSync(path)) return [];
  try {
    const maps = (JSON.parse(readFileSync(path, 'utf8')) as { maps?: ManifestEntry[] }).maps;
    return Array.isArray(maps) ? maps : [];
  } catch { return []; }
}

/** A PNG's size from its IHDR; null when the bytes are not a PNG. */
function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function gitLine(args: string[]): string {
  const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8' });
  return r.status === 0 ? (r.stdout ?? '').trim() : '';
}

export interface Io { out: (line: string) => void; err: (line: string) => void }
const CONSOLE: Io = { out: (s) => { console.log(s); }, err: (s) => { console.error(s); } };

/** The `/@fs/` address of the page-side module on the dev server (Vite allows the workspace root). */
function sceneUrl(): string {
  const abs = resolve(import.meta.dirname, 'mapOverheadScene.ts').replace(/\\/g, '/');
  return abs.startsWith('/') ? `/@fs${abs}` : `/@fs/${abs}`;
}

/** The tool. `env` and `io` are passed in so a test runs it with no disc and no console. */
export async function main(argv: readonly string[], env: NodeJS.ProcessEnv = process.env, io: Io = CONSOLE): Promise<number> {
  let args: OverheadArgs;
  try { args = parseOverheadArgs(argv); } catch (e) {
    io.err(`map-overheads: ${(e as Error).message}`);
    io.err('usage: npx tsx tools/map-overheads.ts [--list] [--maps MP2,MP8] [--out <dir>] [--port 5303]');
    return 2;
  }
  if (args.list) { for (const s of overheadStems()) io.out(s); return 0; }

  const disc = await openDisc(env);
  if (!disc) {
    io.err('map-overheads: no disc -- set SOCOM_DISC (the directory holding RUN/) or SOCOM_ISO (the image); '
      + 'the pictures are drawn from the disc, on a box that holds it, never the hub. Nothing written.');
    return 2;
  }

  const lockScript = join(resolve(env.SOCOM_PC_ROOT ?? DEFAULT_PC_ROOT), 'scripts', 'loop_lock.sh');
  if (existsSync(lockScript)) {
    const lock = askHostLock(env);
    if (!lock.free) { io.err(`map-overheads: the host lock is not free (${lock.line}); no browser started`); return 3; }
    io.out(`map-overheads: host lock ${lock.line}`);
  } else io.out('map-overheads: no host lock script on this host (a host without it has no lock)');

  const build = gitLine(['rev-parse', '--short=9', 'HEAD']) || 'unknown';
  const sourceModified = gitLine(['status', '--porcelain', '--', 'socomlegacy/packages', 'socomlegacy/tools']) !== '';
  const available = new Map<string, string>();
  for (const p of await disc.source.list()) {
    const m = /^RUN\/(MP\d+)\.ZDB$/i.exec(p.replace(/\\/g, '/'));
    if (m) available.set(m[1]!.toUpperCase(), p);
  }

  const { chromium } = await import('@playwright/test');
  const { e2eRenderer } = await import('../packages/viewer/e2e/renderer');
  type Scene = typeof import('./mapOverheadScene');

  const base = `http://localhost:${args.port}`;
  let vite: ChildProcess | null = null;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  const stopVite = (): void => {
    if (!vite?.pid) return;
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(vite.pid), '/T', '/F'], { stdio: 'ignore' });
    else vite.kill();
    vite = null;
  };
  const failed: string[] = [];
  const written = new Map<string, ManifestEntry>(readManifest(args.out).map((e): [string, ManifestEntry] => [e.map, e]));
  try {
    vite = spawn(`npx vite --config packages/viewer/vite.config.ts --port ${args.port} --strictPort`,
      { cwd: REDOTCOM, shell: true, stdio: 'ignore', env: Object.assign({}, env, { VITE_S2U_ROOMS: 'off' }) });
    let up = false;
    for (let i = 0; i < 240 && !up; i++) {
      try { up = (await fetch(`${base}/@vite/client`)).ok; } catch { /* not up yet */ }
      if (!up) await new Promise((r) => setTimeout(r, 500));
    }
    if (!up) throw new Error(`no dev server at ${base} after 120 s`);

    browser = await chromium.launch({ args: e2eRenderer(env.S2U_E2E_RENDERER).args, executablePath: env.PW_CHROMIUM || undefined });
    mkdirSync(args.out, { recursive: true });
    const cache = new Map<string, Uint8Array>();
    for (const map of args.maps) {
      const path = available.get(map);
      if (!path) { failed.push(map); io.err(`map-overheads: ${map}: no RUN/${map}.ZDB on this disc`); continue; }
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(300_000);
        page.on('pageerror', (e) => io.err(`map-overheads: ${map}: page error: ${cleanError(e, disc.root)}`));
        await page.route(/\/__map-overheads$/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
        await page.route(`**${OVERHEAD_DISC_ROUTE}/**`, async (route) => {
          const file = decodeURIComponent(new URL(route.request().url()).pathname.slice(OVERHEAD_DISC_ROUTE.length + 1));
          if (!file || file.split('/').includes('..')) { await route.fulfill({ status: 404, body: '' }); return; }
          try {
            let bytes = cache.get(file);
            if (!bytes) { bytes = await disc.source.read(file); cache.set(file, bytes); }
            // the whole file, 200: HttpAssetSource slices a ranged read from it (correct, only slower)
            await route.fulfill({ status: 200, body: Buffer.from(bytes), headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) } });
          } catch { await route.fulfill({ status: 404, body: '' }); }
        });
        await page.goto(`${base}/__map-overheads`);
        const url = sceneUrl();
        const loaded = await page.evaluate(async ({ url, path }) => {
          const scene = await import(/* @vite-ignore */ url) as Scene;
          return scene.loadOverhead(path);
        }, { url, path });
        if (!loaded.hull) throw new Error('the map has no collision hull to fit the picture to');
        const record = plannedRecord({ map, mapName: loaded.name, build, sourceModified, hull: loaded.hull });
        const drawn = await page.evaluate(async ({ url, projection }) => {
          const scene = await import(/* @vite-ignore */ url) as Scene;
          return scene.renderOverhead(projection);
        }, { url, projection: { width: record.width, height: record.height, unitsPerPixel: record.unitsPerPixel, bounds: record.bounds, clip: record.clip } });
        if (drawn.width !== record.width || drawn.height !== record.height) {
          throw new Error(`the canvas drew ${drawn.width}x${drawn.height}, not ${record.width}x${record.height}`);
        }
        const png = new Uint8Array(await page.locator('#map-overhead').screenshot({ type: 'png' }));
        await page.evaluate(async (url) => { (await import(/* @vite-ignore */ url) as Scene).stopOverhead(); }, url);
        const size = pngSize(png);
        if (!size || size.width !== record.width || size.height !== record.height) {
          throw new Error(`the screenshot is ${size ? `${size.width}x${size.height}` : 'not a PNG'}, not ${record.width}x${record.height}`);
        }
        if (png.length > OVERHEAD_MAX_BYTES_ADAPTATION) throw new Error(`the picture is ${png.length} bytes, over ${OVERHEAD_MAX_BYTES_ADAPTATION}`);
        const sha256 = createHash('sha256').update(png).digest('hex');
        const full: OverheadRecord = { ...record, bytes: png.length, sha256, renderedAt: new Date().toISOString() };
        writeFileSync(join(args.out, record.image), png);
        writeFileSync(join(args.out, `${map}.json`), recordText(full));
        written.set(map, { map, mapName: loaded.name, image: record.image, metadata: `${map}.json`, bytes: png.length, sha256, build });
        io.out(`map-overheads: ${map} ${loaded.name}: ${record.width}x${record.height}, ${record.unitsPerPixel.toFixed(4)} units a pixel, ${drawn.backend}, ${png.length} bytes`);
      } catch (e) {
        failed.push(map);
        io.err(`map-overheads: ${map}: FAILED: ${cleanError(e, disc.root)}`);
      } finally {
        await context.close();
      }
      cache.clear();
    }
    if (written.size) writeFileSync(join(args.out, 'manifest.json'), manifestText([...written.values()]));
  } catch (e) {
    io.err(`map-overheads: ${cleanError(e, disc.root)}`);
    return 1;
  } finally {
    await browser?.close().catch(() => undefined);
    stopVite();
  }
  if (failed.length) { io.err(`map-overheads: ${failed.length} failed: ${failed.join(', ')}`); return 1; }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e: unknown) => { console.error(e); process.exitCode = 1; });
}
