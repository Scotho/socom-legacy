import { execFileSync } from 'node:child_process';
import { sonyNoticePlugin } from './sonyNotice';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, resolveConfig } from 'vite';
import { dsAlias, fontsAlias, shipFontLicences } from '../../../shared/vite';
import { fmvPlugin } from '../../tools/fmvShip';
import { describeLobby, injectLobbyHead, isLobbyId, lobbyStateHash, lobbyStateMaterial, publicLobbyFromJson, withId } from '../central/src/lobbyData';
import { sitePageRoutes } from '../ui/src/routes/sitePaths';
import { devClientErrorSink } from './devClientErrorSink';
import { devLocalProxy, preloadedPageWord } from './devProxy';
import { pwaPlugin } from './pwaPlugin';
import { crossroadsXmasPlugin, isCrossroadsXmasFile, pageCrossroadsXmas } from './crossroadsXmasBuild';
import { releaseVersion } from './releaseVersion';
import { releaseBuiltAt } from '../match/src/releaseStamp';

const here = fileURLToPath(new URL('.', import.meta.url));
const webRoot = fileURLToPath(new URL('../..', import.meta.url));

/**
 * The revision the build came from, for the panel's About (`src/revision.ts`): the short hash, with
 * `-dirty` when anything under `socomlegacy/` differs from it, and `unknown` when git is not there to ask.
 */
function gitRevision(): string {
  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: webRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const hash = git('rev-parse', '--short', 'HEAD');
    return git('status', '--porcelain', '--', '.') ? `${hash}-dirty` : hash;
  } catch {
    return 'unknown';
  }
}

/** The full commit (`git rev-parse HEAD`), or '' when git cannot say. A plain texture pack records it; the short revision cannot (it is not 40 hex). */
function gitCommit(): string {
  try {
    const hash = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: webRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return /^[a-f0-9]{40}$/.test(hash) ? hash : '';
  } catch {
    return '';
  }
}

/**
 * LR-40 (6): the launcher's version, the nearest release tag (`./releaseVersion.ts`), for its badge and App's Version row
 * (`src/console/pageVersion.ts`); the package's version where git names none.
 */
function viewerVersion(): string {
  const pkg = JSON.parse(readFileSync(join(webRoot, 'package.json'), 'utf8')) as { version: string };
  return releaseVersion((...args: string[]) => execFileSync('git', args, { cwd: webRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), process.env, pkg.version);
}

/**
 * NCW-13 (a deploy adaptation): the release's one build stamp, `BUILT_AT` (`YYYY-MM-DDTHH:MMZ`), set once by the release
 * scripts BEFORE the page build (deploy/nightly.sh, deploy/release.sh, deploy/host/update-host.sh) and written as the
 * same string into release.env's RELEASE_BUILT_AT and the web image's release.json `builtAt`; unset or of another form
 * (a development build): the clock, to the minute. `__BUILT_AT__` carries it into the page.
 */
const builtAt = releaseBuiltAt(process.env['BUILT_AT']) ?? `${new Date().toISOString().slice(0, 16)}Z`;

/** When the build ran, UTC, `YYYY-MM-DD HH:MM:SS` -- the s2u site's footer stamp: the release's stamp when one is set. */
const buildStamp = releaseBuiltAt(process.env['BUILT_AT']) !== null ? `${builtAt.slice(0, 10)} ${builtAt.slice(11, 16)}:00` : new Date().toISOString().replace('T', ' ').slice(0, 19);

/**
 * The viewer is its own Vite root inside the workspace. `publicDir` points at `socomlegacy/public`, so the
 * extracted disc tree served at `/maps/` is the app's default `AssetSource` without a copy.
 */
/**
 * `VIEWER_BASE` is the path the built site is served under (for example `/socomlegacy/`, the site's); the dev server
 * and the default build use `/`. The extracted maps are never copied into the build: on a server they are a
 * separate directory mounted beside the site, in dev Vite serves
 * `socomlegacy/public` itself.
 */
/** `redotcom`, `/socomlegacy` and `/socomlegacy/` all mean `/socomlegacy/`; unset means `/`. Only the last path
 *  segment counts, because on Windows Git Bash rewrites a leading-slash value into `C:/Program Files/Git/...`. */
function basePath(value: string | undefined): string {
  const parts = (value ?? '').split(/[\/]+/).filter((p) => p.length > 0);
  const name = parts[parts.length - 1];
  return name ? `/${name}/` : '/';
}

/**
 * The design system and its fonts are read in place from `shared` (no vendored copy since 2026-09-29):
 * `/src/ds/` in `index.html` is aliased to `shared/ds/`, and `fonts.css`'s `/fonts/*.woff2` to `shared/fonts/`,
 * so the build bundles the woff2 files under `base` and `shipFontLicences` copies them and their OFL texts into
 * `<outDir>/fonts/`. `copyPublicDir` stays off: `socomlegacy/public/` is the extracted disc tree, which must never
 * be copied into `dist/`. `packages/viewer/test/build_fonts.test.ts` reads the result.
 */
const publicDir = fileURLToPath(new URL('../../public', import.meta.url));

/**
 * The movie decoder (PLAT-19b, W9.R9; research 120 §6): `fmvPlugin` serves `/fmv/libmpeg2.wasm` from
 * `packages/fmv/wasm/out/` in dev and, at the end of a build, ships it into `<outDir>/fmv/` with upstream's `COPYING`
 * and the source offer -- when the dev host has built it (`build.sh`; never committed) -- then fails the build if the
 * output holds a movie (`.pss`, `.m2v` or a transcode), which CI's `npm run build` thereby checks. The worker
 * (`src/movieWorker.ts`) is an ES module worker like `src/worker.ts` (`worker.format` below).
 */
const fmvWasm = fileURLToPath(new URL('../fmv/wasm', import.meta.url));

/**
 * LATER 1615 (a build adaptation; nothing the game does changes): every file under `src/variants/data/` -- the Day
 * variants' data, the owner's named exception (H490/H491, OT.R155; OT.R158 for MP8 day) -- is emitted as a named asset
 * file, never inlined. Under Vite's 4 KiB default each small JSON file (key, props-key, provenance, settings, textures)
 * became a chunk holding a base64 data: URI, which the artifact leak check reads as opaque key material (v0.4.32.2's five
 * allow rows). The page fetches the same bytes from the file's URL (`src/variants/profiles.ts`' globs still decide which
 * files a build emits). Any other file: undefined, Vite's own 4 KiB limit (test/variants/variantDataAssets.test.ts).
 */
export function variantDataInline(file: string): false | undefined {
  return relative(here, file).replace(/\\/g, '/').startsWith('src/variants/data/') ? false : undefined;
}

export default defineConfig(({ command, isPreview }) => {
  const release = gitRevision();
  const commit = gitCommit();
  // OT.R251 (a build adaptation): the fan map's pair in this build, checked, or none; a partial or wrong pair fails here.
  const xmas = pageCrossroadsXmas(command);
  // CX-13: the setup page's backdrop media (the background video, its poster, the cards' captures) is no longer shipped
  // or announced -- no page has read it since CX-9b. The Sony notice it also emitted went with the last Sony art (the
  // owner, 2026-10-18: "yeah sure, remove if we're not using it"; the console launcher plan's Log).
  return {
  root: here,
  // appType stays Vite's default, `spa`: the menu flow's deep routes are answered with index.html (OT.R10;
  // test/menuRoutesServe.test.ts) -- since CX-9a (CX.R8, the owner, 2026-10-12) the console launcher, whose hand-over
  // keeps a menu path for the front end's router (src/console/adapters/gamePath.ts). The project pages are extra HTML
  // inputs beside it, and `projectRoutes` below sends `/news`, `/roadmap`, `/journey`, `/archive`, `/server`, `/status` to theirs,
  // `/console` (the console's first address, kept as an alias) to index.html, and `/setup`, `/testroom` (OT.R19) and
  // `/playtest` (PTT-9) to the old page, setup/index.html, before that fallback (test/console/route.test.ts).
  base: basePath(process.env.VIEWER_BASE),
  publicDir,
  // Development only. The local stack and the standalone Lobby proxy have separate opt-ins.
  server: { port: 5173, strictPort: true, ...withProxy(devLocalProxy(process.env, command, isPreview, preloadedPageWord)) },
  build: {
    outDir: fileURLToPath(new URL('../../dist/viewer', import.meta.url)), emptyOutDir: true, copyPublicDir: false,
    assetsInlineLimit: variantDataInline,   // LATER 1615: the Day variant data as named files, never inlined base64
    // Vite writes each HTML input at its path under `root`: `index.html` is the site's `/`, `<page>/index.html` its `/<page>/`.
    rollupOptions: { input: {
      // The console launcher (the S2U Briefing design system's "Console launcher"; OT.R28): the base path's page since
      // CX-9a (CX.R8, the owner, 2026-10-12: it "becomes the new launcher default"); `/console` is its alias.
      console: join(here, 'index.html'),
      // The old page (the setup page, the test room's and the playtest sheet's page; `src/entry.ts`), at /setup since CX-9a.
      setup: join(here, 'setup/index.html'),
      news: join(here, 'news/index.html'),
      roadmap: join(here, 'roadmap/index.html'), journey: join(here, 'journey/index.html'), archive: join(here, 'archive/index.html'),
      server: join(here, 'server/index.html'),
      status: join(here, 'status/index.html'),
      // FP-14 (FP.R10; a browser adaptation): the agent connection's public setup page.
      agent: join(here, 'agent/index.html'),
      // LCM-11b: the stats pages (`sitePaths.ts` `STATS_PAGES`), each its own document: /leaderboard.
      leaderboard: join(here, 'leaderboard/index.html'),
      // LCM-16: /match/<id> and /player/<name>, each its own document under the leaderboard's section (outside the /match/
      // and /player/ prefixes the box answers, so central can fetch them from the page origin); central injects the head.
      match: join(here, 'leaderboard/match/index.html'),
      player: join(here, 'leaderboard/player/index.html'),
    } },
  },
  worker: { format: 'es', plugins: () => [crossroadsXmasPlugin(xmas)] },   // OT.R251: the workers load the fan map's files too
  define: { __S2U_XMAS_FILES__: JSON.stringify(xmas.pair !== null), /* OT.R251: the offer follows the files (`@s2u/archive` `eventAvailable`) */ __VIEWER_REV__: JSON.stringify(release), __VIEWER_COMMIT__: JSON.stringify(commit), __BUILD_STAMP__: JSON.stringify(buildStamp), __BUILT_AT__: JSON.stringify(builtAt), __VIEWER_VERSION__: JSON.stringify(viewerVersion()),
    // Lane X2 (a browser adaptation): the Xbox host app's test download and its guide, set by the owner at build time;
    // unset, empty, and System's two rows are absent (`src/console/xboxHostLinks.ts`).
    __XBOX_HOST_DOWNLOAD_URL__: JSON.stringify(process.env.XBOX_HOST_DOWNLOAD_URL ?? ''), __XBOX_HOST_GUIDE_URL__: JSON.stringify(process.env.XBOX_HOST_GUIDE_URL ?? '') },
  resolve: { alias: [dsAlias, fontsAlias] },
  plugins: [crossroadsXmasPlugin(xmas), pwaPlugin({ release, fetchedOnLoad: (source) => isCrossroadsXmasFile(xmas, source) }), shipFontLicences(), fmvPlugin(fmvWasm), lobbyLinkHeadPlugin(), sonyNoticePlugin(join(here, 'src/assets/sony/NOTICE.txt')), {
    name: 'protect-local-stack-data',
    apply: 'serve',
    async config() {
      // Setting fs.deny replaces Vite's defaults. Keep the installed version's protections
      // and protect local stores, Host registration files and private playtest sessions.
      const defaults = await resolveConfig({ configFile: false, envFile: false, logLevel: 'silent' }, 'serve');
      return { server: { fs: { deny: [...defaults.server.fs.deny, '**/.local-stack/**', '**/.playtest/**'] } } };
    },
  }, {
    name: 'project-page-routes',
    // Vite's HTML fallback does not resolve /news to news/index.html without this rewrite.
    // Keep dev and preview equivalent to the static host's clean-route contract.
    configureServer(server) { projectRoutes(server.middlewares, server.config.base); statsPageRoutes(server.middlewares, server.config.base); },
    configurePreviewServer(server) { projectRoutes(server.middlewares, server.config.base); statsPageRoutes(server.middlewares, server.config.base); },
  }, {
    // LATER 950 (a development adaptation, a test aid; `./devClientErrorSink`): the local servers answer the page's client
    // error beacon (`POST /api/client-error`, 204) as central does, unless the dev proxy forwards `/api` to a local server.
    name: 'dev-client-error-sink',
    configureServer(server) { const sink = devClientErrorSink(process.env); if (sink) server.middlewares.use(sink); },
    configurePreviewServer(server) { const sink = devClientErrorSink(process.env); if (sink) server.middlewares.use(sink); },
  }],
  };
});

/** The `proxy` key only when there is one, so the config without the variable is the config as it was. */
function withProxy(proxy: ReturnType<typeof devLocalProxy>): { proxy?: NonNullable<ReturnType<typeof devLocalProxy>> } {
  return proxy ? { proxy } : {};
}

/**
 * The clean routes: each page's path segment under the base -> the HTML file under `root` that answers it (the segment
 * and its slash form; with `below`, every HTML request under it too), before Vite's own fallback, which answers every
 * other HTML request with `index.html`, the console launcher since CX-9a. The static host's copy of this contract is
 * `shared/deploy/site/nginx.conf` (its `/setup`, `/testroom` and `/playtest` lines since CX-9b, held by `test/menuRoutesServe.test.ts`).
 */
// The project pages, the launcher's alias (`/console`), and the game page's paths (`/setup`; the test room, the playtest's
// sheet and the forge, each with the paths below it): the site path table's (`@s2u/ui` `sitePaths.ts`, the URL pathing
// consolidation), no longer written here.
const PAGE_ROUTES: readonly { readonly page: string; readonly file: string; readonly below?: true }[] = sitePageRoutes();

/** LINK-4 in dev: the page origin is Vite, so the head is injected here. The live card is fetched when the proxy port is set. */
function lobbyLinkHeadPlugin(): import('vite').Plugin {
  return {
    name: 'lobby-link-head',
    apply: 'serve',
    async transformIndexHtml(html, ctx) {
      const path = (ctx.originalUrl ?? '').split('?')[0] ?? '';
      const m = /\/online\/lobby\/([A-Za-z0-9_-]{10,22})\/?$/.exec(path);
      const id = m && isLobbyId(m[1]!) ? m[1]! : null;
      if (!id) return html;
      const ended = describeLobby(null);
      let lobby = withId(ended, id, lobbyStateHash(lobbyStateMaterial(ended)));
      const port = process.env['S2U_DEV_PROXY_PORT'];
      if (port && /^\d{1,5}$/.test(port)) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/api/lobby/${id}`);
          if (res.ok) lobby = publicLobbyFromJson(await res.json(), id);
        } catch { /* the generic card: central is not up */ }
      }
      return injectLobbyHead(html, lobby, '');
    },
  };
}

/** `prefix` is the resolved base (`VIEWER_BASE` or an inline `base`), so the rewrite follows the page's base. */
function projectRoutes(middlewares: import('vite').Connect.Server, prefix: string): void {
  middlewares.use((req, _res, next) => {
    const [path, query] = (req.url ?? '').split('?');
    // A path below a page is an HTML request (Vite's fallback's test): a module or an asset under it is left alone.
    const html = req.headers.accept === undefined || req.headers.accept === '' || req.headers.accept.includes('text/html');
    for (const r of PAGE_ROUTES) {
      const at = `${prefix}${r.page}`;
      if (path === at || path === `${at}/` || (r.below && html && path!.startsWith(`${at}/`))) {
        req.url = `${prefix}${r.file}${query === undefined ? '' : `?${query}`}`;
        break;
      }
    }
    next();
  });
}

/**
 * LCM-16 (the LIVE cards plan, LCM.R18 (e)): the stats pages whose address carries a value -- `/match/<id>` and
 * `/player/<name>` -- and the document that answers each (`leaderboard/match/index.html`, `leaderboard/player/index.html`).
 * In production central answers the address with the document, its head injected (`matchPageHttp.ts`, `playerPageHttp.ts`);
 * in development and preview `statsPageRoutes` rewrites to it. A development adaptation: nothing of the game.
 */
const STATS_DOCUMENTS_ADAPTATION: Readonly<Record<string, string>> = { match: 'leaderboard/match/index.html', player: 'leaderboard/player/index.html' };

/**
 * The document a page request names, under `prefix` (the resolved base), its query kept -- `<base>match/<id>` and
 * `<base>player/<name>` (one segment, a trailing slash allowed), for an HTML request (an `accept` naming HTML, or none);
 * anything else null.
 */
export function statsDocumentFor(url: string, prefix: string, accept: string | undefined): string | null {
  if (accept !== undefined && accept !== '' && !accept.includes('text/html')) return null;
  const q = url.indexOf('?');
  const path = q < 0 ? url : url.slice(0, q);
  if (!path.startsWith(prefix)) return null;
  const parts = path.slice(prefix.length).split('/');
  if (parts[parts.length - 1] === '') parts.pop();
  if (parts.length !== 2 || parts[1] === '') return null;
  const file = Object.prototype.hasOwnProperty.call(STATS_DOCUMENTS_ADAPTATION, parts[0]!) ? STATS_DOCUMENTS_ADAPTATION[parts[0]!] : undefined;
  return file === undefined ? null : `${prefix}${file}${q < 0 ? '' : url.slice(q)}`;
}

/** LCM-16: the dev server's and preview's rewrite of the stats pages' addresses to their documents (`statsDocumentFor`). */
function statsPageRoutes(middlewares: import('vite').Connect.Server, prefix: string): void {
  middlewares.use((req, _res, next) => {
    const to = statsDocumentFor(req.url ?? '', prefix, req.headers.accept);
    if (to !== null) req.url = to;
    next();
  });
}
