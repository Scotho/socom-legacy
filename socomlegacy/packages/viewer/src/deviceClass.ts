import { readGraphicsBackend, type GraphicsBackendPreference } from './graphicsBackend';
import { pageSoftwareProbe, resetPageSoftwareProbeForTest, type SoftwareProbe } from './softwareRenderer';
import { wantsTouchControls } from './touch';

/**
 * VS-7 (the video settings plan, product track; the spec `docs/specs/2026-11-07-video-settings-design.md` §4.4 item 1):
 * the device class Automatic starts from. **A browser adaptation, every value and table here**: the console had one
 * device, so no original value stands behind a class, a signal or a threshold; none changes what the game does -- the
 * class picks only how the same picture is drawn (`./autoQuality`'s start rows).
 *
 * - **xbox**: the saved Xbox pick (`./graphicsBackend` `selectXboxGraphics`; "Request Game Files (XBOX)" writes it where
 *   the browser names no graphics part, and `./xboxSetup` asks about one on another device), or -- **VS.R1**
 *   (2026-11-07, the owner's word: "when certain") -- the user agent's `/\bXbox\b/` token **and** a Direct3D11 WebGL
 *   renderer string, both (the Series X reads ANGLE D3D11). The token with a string that is not D3D11, or D3D11 alone,
 *   is not an Xbox (and since XBOX-TOKEN-NOSTRING, below, the token with no string at all is one).
 *   **XBOX-SRAKMD** (2026-11-10; VS.R1 widened, the owner's word chosen in the main controller's seat: "Treat the
 *   Xbox kernel driver name in the GPU string as a certain Xbox signal; every Xbox defaults to WebGL2 again as v0.4.18
 *   intended."):
 *   or the renderer string naming the console's own graphics driver (`XBOX_DRIVER_TOKEN_ADAPTATION`), on its own. b0's
 *   read of central's client_errors: v0.4.18 pages whose renderer string read "ANGLE (Microsoft, SraKmd_arden ...
 *   Direct3D11 ...)" drew WebGPU on Automatic and lost the device, so their agent carried no `Xbox` token and the
 *   two-signal bar missed them.
 *   **XBOX-TOKEN-NOSTRING** (2026-11-11; VS.R1 read by the main controller under the owner's delegated authority: a
 *   fresh review of the release's renderer slice found an Xbox page whose WebGL probe names no renderer -- a refused
 *   context, a masked debug name -- left off the class, so Automatic asked WebGPU): the agent's token with NO renderer
 *   string is an Xbox too. No string contradicts nothing; a string that is not Direct3D11 still does (the token alone
 *   with a Metal renderer is not an Xbox).
 * - **software**: the WebGL probe's renderer string names a software rasteriser (`./softwareRenderer`).
 * - **touch**: `./touch` `wantsTouchControls`.
 * - **lowMemory**: `navigator.deviceMemory` known and under `LOW_MEMORY_GB_ADAPTATION`.
 * - **high**: the renderer string names a discrete desktop part (`DISCRETE_GPU_HINTS_ADAPTATION`) and the device memory is
 *   at least `HIGH_MEMORY_GB_ADAPTATION`; or it names a Mac's own Apple chip (MAC-SHARP, `APPLE_MAC_CHIP_ADAPTATION`).
 * - **standard**: everything else.
 */
export type DeviceClass = 'xbox' | 'software' | 'touch' | 'lowMemory' | 'standard' | 'high';

/** What the class is read from. */
export interface DeviceSignals {
  userAgent: string;
  /** The WebGL probe's renderer string; null when none was named. */
  renderer: string | null;
  /** The renderer string names a software rasteriser. */
  software: boolean;
  touch: boolean;
  /** `navigator.deviceMemory`, GB; absent when the browser does not say. */
  deviceMemory?: number;
  /** The Xbox pick saved on this browser (or `?renderer=xbox`). */
  xboxPick: boolean;
}

/** VS.R1's user-agent token (a browser adaptation): Microsoft's console string carries "Xbox; Xbox One"; no PC, Mac or phone browser does. */
export const XBOX_AGENT_TOKEN_ADAPTATION = /\bXbox\b/;
/** VS.R1's renderer signal (a browser adaptation): the console's Edge draws WebGL through ANGLE's Direct3D11 back end. */
export const XBOX_RENDERER_TOKEN_ADAPTATION = /Direct3D11/i;
/**
 * XBOX-SRAKMD's driver signal (a browser adaptation): the console's kernel graphics driver as ANGLE names it ("SraKmd_arden",
 * the Series X's GPU, seen on central's beacons; the Series S's under the same driver name is assumed, not seen). A word
 * with its underscore, or (2026-12-23, seen in the perf reports) with no chip and its device number after it: no PC, Mac or
 * phone part is named so.
 */
export const XBOX_DRIVER_TOKEN_ADAPTATION = /\bSraKmd(?:_| \(0x)/i;
/** The device memory under which a browser is low-memory, GB (a browser adaptation; `./lobbyPrepare`'s 4 GB likewise). */
export const LOW_MEMORY_GB_ADAPTATION = 4;
/** The device memory at or above which a discrete part is the high class, GB (a browser adaptation). */
export const HIGH_MEMORY_GB_ADAPTATION = 8;
/**
 * The renderer-string hints of a discrete desktop graphics part (a browser adaptation): a hint table only, no benchmark
 * download (the spec §4.4: detect-gpu's benchmark data stopped updating 2025-12). Matched anywhere in the string; ANGLE
 * wraps the name in its own.
 */
export const DISCRETE_GPU_HINTS_ADAPTATION: readonly RegExp[] = [/NVIDIA GeForce (?:RTX|GTX)/i, /AMD Radeon RX/i, /Intel\(R\) Arc|Intel Arc/i];

/**
 * MAC-SHARP (the owner, 2026-12-23: "Let Macs with Apple chips start at full sharpness <-- approved"; a browser
 * adaptation, no original): a Mac's own Apple chip as the renderer string names it -- Chrome's and Edge's "Apple M2 Pro",
 * Firefox's "Apple M1, or similar". On the standard start such a Mac drew half its screen's pixels each way, and on a
 * 60 Hz screen the first-match probe (raised only under 10 ms a frame) could never lift it. The device memory is not
 * asked: Firefox does not tell it, and no Mac with these chips has under `HIGH_MEMORY_GB_ADAPTATION`. Not matched: Safari's "Apple GPU" (an
 * Intel Mac's string too), a phone's "Apple A17 Pro GPU", a virtual machine's part; a tablet is the touch class first.
 * Only Automatic's start: the probe and the dynamic scale still take a slow one down (`./autoQuality`, `./matchViewport`).
 */
export const APPLE_MAC_CHIP_ADAPTATION = /\bApple M\d+\b/;

/** The class (pure): the first of xbox, software, touch, lowMemory, high that holds, else standard. */
export function detectDeviceClass(s: DeviceSignals): DeviceClass {
  if (s.xboxPick) return 'xbox';
  // XBOX-TOKEN-NOSTRING: the token with no renderer string at all (a refused context, a masked debug name) is an Xbox too.
  if (XBOX_AGENT_TOKEN_ADAPTATION.test(s.userAgent) && (!s.renderer || XBOX_RENDERER_TOKEN_ADAPTATION.test(s.renderer))) return 'xbox';
  if (XBOX_DRIVER_TOKEN_ADAPTATION.test(s.renderer ?? '')) return 'xbox';   // XBOX-SRAKMD: the driver alone
  if (s.software) return 'software';
  if (s.touch) return 'touch';
  const memory = typeof s.deviceMemory === 'number' && Number.isFinite(s.deviceMemory) ? s.deviceMemory : null;
  if (memory !== null && memory < LOW_MEMORY_GB_ADAPTATION) return 'lowMemory';
  const discrete = s.renderer !== null && DISCRETE_GPU_HINTS_ADAPTATION.some((re) => re.test(s.renderer!));
  if (discrete && memory !== null && memory >= HIGH_MEMORY_GB_ADAPTATION) return 'high';
  if (s.renderer !== null && APPLE_MAC_CHIP_ADAPTATION.test(s.renderer)) return 'high';   // MAC-SHARP
  return 'standard';
}

/**
 * The signals of a page: its user agent, the probe's renderer string and verdict, the touch query, the device memory and
 * the saved Xbox pick. Never throws: a part that cannot be read is absent. A browser that makes no WebGL context at all
 * (the probe's verdict "software" with no string) is not classed software here -- it draws nothing either way, and the
 * no-GPU notice (`./softwareRendererNotice`) still tells the player; only a string naming a rasteriser is.
 */
export function readDeviceSignals(win: { navigator?: { userAgent?: string; deviceMemory?: number } }, probe: () => SoftwareProbe): DeviceSignals {
  const part = <T,>(f: () => T, otherwise: T): T => { try { return f(); } catch { return otherwise; } };
  const found = part(probe, { renderer: null, software: false });
  const memory = part(() => win.navigator?.deviceMemory, undefined);
  const s: DeviceSignals = {
    userAgent: part(() => win.navigator?.userAgent ?? '', ''),
    renderer: found.renderer,
    software: found.renderer !== null && found.software,
    touch: part(() => wantsTouchControls(), false),
    xboxPick: part(() => readGraphicsBackend() === 'xbox', false),
  };
  if (typeof memory === 'number') s.deviceMemory = memory;
  return s;
}

/**
 * The page's renderer probe, made once a page load: it makes (and loses) a throwaway WebGL context. N1b: the memo is
 * `./softwareRenderer` `pageSoftwareProbe`, shared with the error beacon, the perf line and the no-GPU notice.
 */
export function pageRendererProbe(): SoftwareProbe { return pageSoftwareProbe(); }

/** Tests only: the page's probe forgotten, so the next read makes it again. */
export function resetPageRendererProbeForTest(): void { resetPageSoftwareProbeForTest(); }

/** The page's signals: the probe once a page load, the rest read now (the Xbox pick may be saved or cleared meanwhile). */
export function pageDeviceSignals(): DeviceSignals {
  return readDeviceSignals(globalThis as { navigator?: { userAgent?: string; deviceMemory?: number } }, pageRendererProbe);
}

/** The page's device class. */
export function pageDeviceClass(): DeviceClass {
  return detectDeviceClass(pageDeviceSignals());
}

/**
 * S2 (the controller's level-3 review of mega; the video settings plan's Log, 2026-11-10): the backend the Xbox class's
 * Automatic draws on; `CLASS_START_ADAPTATION`'s xbox row (`./autoQuality`) reads it (F2). A browser adaptation, no original (VS-7):
 * the console had one renderer.
 */
export const XBOX_GRAPHICS_ADAPTATION = 'webgl2' as const;

/**
 * S2: the backend a resolved choice asks for on `deviceClass` -- VS-7's Xbox class on WebGL2 under every preset, not only
 * Automatic: a named preset's rows carry `graphics: 'auto'` (`./videoSettings`) and the test room's and the Forge's
 * renderers read `readGraphicsBackend()`, and 'auto' asks WebGPU (`./graphicsBackend` `asksForWebGPU`). Only 'auto' on the
 * Xbox class changes (to `XBOX_GRAPHICS_ADAPTATION`). XBOX-WEBGL2-ONLY (#790, 2026-11-14; the main controller's
 * product-track safety call, for the owner to overturn): a WebGPU choice on the Xbox class -- the player's saved or handed-in
 * 'webgpu', or the address's (`?renderer=webgpu`, or `?renderer=auto`, which asks WebGPU) -- is WebGL2 too, override or not
 * (`overridden` no longer exempts the class): a console page's WebGPU device was lost on 2026-11-13T20:18:30Z (central's
 * contextdiag, `gpudevicelost`, the console's own adapter). 'webgl2' and the Xbox pick ('xbox', the Xbox preset) are kept,
 * and every other class is as before, its address override included. `./renderer`'s `createRenderer` applies it. A browser
 * adaptation: which backend draws the same picture, nothing the game does.
 */
export function classGraphics(graphics: GraphicsBackendPreference, deviceClass: DeviceClass, _overridden: boolean): GraphicsBackendPreference {
  return deviceClass === 'xbox' && (graphics === 'auto' || graphics === 'webgpu') ? XBOX_GRAPHICS_ADAPTATION : graphics;
}

/**
 * MAC-FLOOR step 1 (INTAKE I-3, tier 1 row 18; player report B-64; a browser adaptation, product track, no original: the
 * console had one renderer): the WebGL renderer strings of an Apple GPU -- Apple silicon's Mac parts (Chrome's ANGLE
 * "ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, ...)", Firefox's "Apple M2"), the phone and tablet parts
 * ("Apple A17 Pro GPU") and Safari's masked "Apple GPU" -- which Safari reports for EVERY Mac, an Intel one included, so
 * Safari on any Mac and on iOS draws WebGL2 under Automatic: a conservative call (Safari's WebGPU is not Dawn and was not
 * tested on the fault). Chrome or Firefox on an Intel or AMD Mac names its part and is not one (its GPU does not draw in
 * tiles; untested there), nor is a virtual machine's "Apple Paravirtual device".
 */
export const APPLE_GPU_RENDERER_ADAPTATION = /\bApple (?:M\d+|A\d+|GPU)\b/;

/** Whether a WebGL renderer string names an Apple GPU (`APPLE_GPU_RENDERER_ADAPTATION`); an absent string is not one. */
export function appleGpu(renderer: string | null): boolean {
  return renderer !== null && APPLE_GPU_RENDERER_ADAPTATION.test(renderer);
}

/** The page's probe (made once a page load, `pageRendererProbe`) names an Apple GPU. Never throws. */
export function pageAppleGpu(): boolean {
  try { return appleGpu(pageRendererProbe().renderer); } catch { return false; }
}

/**
 * MAC-FLOOR: the backend Automatic draws on with an Apple GPU outside a Chromium browser -- Safari (any Mac, iOS, iPadOS)
 * and Firefox -- a browser adaptation (`appleGraphics`). MAC-AUTO-WEBGPU: Safari's WebGPU (not Dawn) is untested on the
 * fault and its masked "Apple GPU" string names every Mac, so it stays WebGL2 under Automatic until a tester's run on it.
 */
export const APPLE_GRAPHICS_ADAPTATION = 'webgl2' as const;

/**
 * MAC-AUTO-WEBGPU (the controller's order 2026-11-23 on the owner's standing word, "if it comes back that webgpu works, we
 * can go back to allowing auto to use webgpu where appropriate"; a browser adaptation, product track): the backend
 * Automatic draws on with an Apple GPU in a CHROMIUM browser (Chrome, Edge). A tester's M1 Pro (Lightspeed, PR #870's
 * comment 2026-11-23T04:03Z; Chrome 157, WebGPU adapter apple/metal-3, v0.4.30 fecc6ba05d; a rendered browser run, 120
 * poses a check) drew WebGPU with the invariant mark alone (`./invariantPosition`, kept on every Apple GPU) within one
 * edge of WebGL2: Fish Hook 1 of 120 flagged (33 before), the held pose 0 of 30 (30 before), Frostfire 3 (32),
 * Crossroads 1 (11), Desert Glory 2 (19); no page error or black canvas in 17 loads. The coplanar offset changed nothing
 * and stays off. Safari was not run.
 */
export const APPLE_CHROMIUM_GRAPHICS_ADAPTATION = 'webgpu' as const;

/** ANGLE's Metal renderer in a WebGL renderer string: Chrome's and Edge's (Safari masks its string; Firefox names the part). */
const ANGLE_METAL_RENDERER = /\bANGLE Metal Renderer\b/;

/**
 * MAC-AUTO-WEBGPU: whether the browser is Chromium -- its client hints (`navigator.userAgentData.brands`, Chromium's own,
 * secure pages only) name Chromium, or, on a page without them (a LAN address), its WebGL renderer string is ANGLE's Metal
 * renderer, which only a Chromium browser reports on a Mac. Safari (no client hints, "Apple GPU") and Firefox ("Apple M2")
 * are not. Never throws.
 */
export function chromiumBrowser(nav: { userAgentData?: { brands?: readonly { brand: string }[] } } | undefined, renderer: string | null): boolean {
  try {
    if (nav?.userAgentData?.brands?.some((b) => b.brand === 'Chromium')) return true;
  } catch { /* a hint that throws is no hint */ }
  return renderer !== null && ANGLE_METAL_RENDERER.test(renderer);
}

/** The page's browser is Chromium (`chromiumBrowser` on the page's navigator and its probe's renderer). Never throws. */
export function pageChromium(): boolean {
  try {
    return chromiumBrowser((globalThis as { navigator?: { userAgentData?: { brands?: readonly { brand: string }[] } } }).navigator, pageRendererProbe().renderer);
  } catch { return false; }
}

/**
 * MAC-FLOOR step 1: the backend a resolved choice asks for on an Apple GPU. A tester's M1 Pro (Chrome 157, 2026-11-21,
 * agent-mail evidence/floor-flicker-mac-2026-11-21/RESULTS.md: a rendered browser run, 120 poses a check) drew the world's
 * detail pass missing in 32 px screen tiles on WebGPU on all four maps tried, and clean on WebGL2 at the same poses; so
 * Automatic ('auto') drew WebGL2 there. MAC-AUTO-WEBGPU (2026-11-23): with the invariant mark the tiles are gone on
 * WebGPU in Chrome, so in a Chromium browser Automatic draws WebGPU again (`APPLE_CHROMIUM_GRAPHICS_ADAPTATION`), and
 * elsewhere -- Safari, Firefox -- WebGL2 (`APPLE_GRAPHICS_ADAPTATION`) until tested. A player's own WebGPU (saved, handed
 * in, or the address's `?renderer=webgpu`), WebGL2 and the Xbox pick are kept: only 'auto' changes. `./renderer`'s
 * `createRenderer` applies it after `classGraphics`; the match entry gate and the video page's Detected line read it too.
 * Which backend draws the same picture, nothing the game does.
 */
export function appleGraphics(graphics: GraphicsBackendPreference, apple: boolean, chromium: boolean = pageChromium()): GraphicsBackendPreference {
  if (!apple || graphics !== 'auto') return graphics;
  return chromium ? APPLE_CHROMIUM_GRAPHICS_ADAPTATION : APPLE_GRAPHICS_ADAPTATION;
}
