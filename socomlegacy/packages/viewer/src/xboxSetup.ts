import { pageDeviceSignals, XBOX_AGENT_TOKEN_ADAPTATION, XBOX_DRIVER_TOKEN_ADAPTATION, type DeviceSignals } from './deviceClass';
import { DETAIL_DISTANCE_KEY, detailDistanceKeeper, readDetailDistance } from './detailDistance';
import { GRAPHICS_BACKEND_KEY, graphicsBackendOverride, selectXboxGraphics } from './graphicsBackend';
import { PICTURE_KEY } from './picture';
import { readPreference, savePreference } from './startupSettings';
import { videoSettingsKeeperV2 } from './videoSettings';

/**
 * XBOX-PICK-WRONG (the owner, 2026-12-23, the frame review's improvement 1; product track, **a browser adaptation with no
 * original**): a browser that carries the saved Xbox pick ("Request Game Files (XBOX)" wrote it on any device until then) though it
 * names a graphics part no Xbox has goes back to its own picture. It changes no rule of the game.
 *
 * A console must never lose its setup, so the answer is "wrong" only when everything speaks against one: the pick is the
 * saved one, the agent carries no `Xbox` token, and the renderer string names a part of `NOT_XBOX_GPU_ADAPTATION`. No
 * string, a masked one, the console's own driver, an AMD part under no retail name ("AMD Radeon(TM) Graphics": the
 * console's own part is AMD's): kept.
 */

/** Parts by the names their makers sell them under; none is in an Xbox (a browser adaptation, a hint table only). */
export const NOT_XBOX_GPU_ADAPTATION: readonly RegExp[] = [
  /\bNVIDIA\b/i, /\bGeForce\b/i, /\bIntel\b/i, /\bApple\b/, /\bAdreno\b/i, /\bMali-/i, /\bImmortalis\b/i, /\bPowerVR\b/i, /\bXclipse\b/i,
  /\bRadeon(?: ?\(TM\))? (?:RX|Pro|HD|R[579]|Vega|VII|\d{3}M)\b/i,
];

/** What the page does about a wrong pick: 'ask' once, or 'quiet', back without a question. One switch, the owner's to choose. */
export type WrongPickWay = 'ask' | 'quiet';
export const WRONG_PICK_WAY_ADAPTATION: WrongPickWay = 'ask';

/** Set once the player has answered, or put the question away with Circle: it is not asked again on this browser. */
export const XBOX_PICK_ASKED_KEY = 's2u.viewer.xboxPickAsked';

/** The question, behind the console's Confirm (No first and focused). */
export const XBOX_PICK_CONFIRM = {
  title: 'Use the normal picture?',
  lead: 'This doesn’t look like an Xbox, but the game is using the picture made for one here: less sharp, and with less detail.',
  no: 'No, keep it',
  yes: 'Yes, use the normal picture',
} as const;
export const XBOX_PICK_DONE = 'Normal picture on. Automatic chooses for this device.';
/** Said instead where rows set by hand, or the PS2 picture, are saved: they stay, so the picture may look as it did. */
export const XBOX_PICK_DONE_KEPT = 'Xbox setup off. Your own video settings stay; Options can restore the defaults.';

/** Whether the saved pick is on a device that names a part no Xbox has (pure). */
export function xboxPickWrong(saved: string | null, s: Pick<DeviceSignals, 'userAgent' | 'renderer'>): boolean {
  if (saved !== 'xbox' || !s.renderer) return false;
  if (XBOX_AGENT_TOKEN_ADAPTATION.test(s.userAgent) || XBOX_DRIVER_TOKEN_ADAPTATION.test(s.renderer)) return false;
  return NOT_XBOX_GPU_ADAPTATION.some((re) => re.test(s.renderer!));
}

let signals: () => Pick<DeviceSignals, 'userAgent' | 'renderer'> = pageDeviceSignals;
let way: WrongPickWay = WRONG_PICK_WAY_ADAPTATION;
/** Tests only: the signals and the way read (null: the page's). */
export function setXboxSetupForTest(o: { signals?: typeof signals; way?: WrongPickWay } | null): void {
  signals = o?.signals ?? pageDeviceSignals;
  way = o?.way ?? WRONG_PICK_WAY_ADAPTATION;
}

/** What is to be done now: nothing, the question, or the quiet return. The graphics part is read only where a pick is saved. */
export function wrongPickStep(): WrongPickWay | null {
  if (readPreference(GRAPHICS_BACKEND_KEY) !== 'xbox' || graphicsBackendOverride() !== null) return null;   // `?renderer=` decides that load
  if (way === 'ask' && readPreference(XBOX_PICK_ASKED_KEY)) return null;
  return xboxPickWrong('xbox', signals()) ? way : null;
}

/**
 * Whether the browser names no graphics part at all: "Request Game Files (XBOX)" (`./console/grammar` `openShare`) writes
 * the Xbox pick only there, for a console nothing recognises (22 matches of the perf reports named none). A device that
 * names its part keeps the picture its class gives it. The engines' stand-ins for a withheld name count as none.
 *
 * An unclear name ("AMD Custom GPU", "AMD Radeon(TM) Graphics") counts as named (the main controller, 2026-12-23): every
 * console in the 20,452 perf reports of that week named its driver, in one of the two spellings `./deviceClass` knows, or
 * named nothing, while PCs do carry such names. The first report of a console under one changes this rule.
 */
export function namesNoCard(): boolean {
  const { renderer } = signals();
  return !renderer || /^(?:WebKit WebGL|Mozilla)$/i.test(renderer);
}

/**
 * The file request's pick. A new pick is a new question: the part may have gone unread this once (a refused context) on a PC
 * that answered an earlier one. A pick already saved, and kept on purpose, stays answered.
 */
export function pickForUnnamedConsole(): void {
  if (!namesNoCard()) return;
  if (readPreference(GRAPHICS_BACKEND_KEY) !== 'xbox') savePreference(XBOX_PICK_ASKED_KEY, '');
  selectXboxGraphics();
}

/** The question was answered, either way: not again on this browser. */
export function wrongPickAsked(): void { savePreference(XBOX_PICK_ASKED_KEY, '1'); }

/**
 * Back to the device's own picture: the pick alone is dropped, as Options' "Not right?" drops it; Automatic then reads the
 * device again. Every row, and the PS2 picture, that the player set by hand stays. Returns what is true to say of it.
 */
export function dropWrongPick(): string {
  const video = videoSettingsKeeperV2();
  const detail = readPreference(DETAIL_DISTANCE_KEY) === null ? null : readDetailDistance();
  video.set({ graphics: 'auto' });
  // Under Automatic that lays every row afresh, the detail distance too, which the Forge sets without leaving Automatic: put back.
  if (detail !== null) detailDistanceKeeper().set(detail);
  return video.get().preset === 'auto' && readPreference(PICTURE_KEY) !== 'ps2' ? XBOX_PICK_DONE : XBOX_PICK_DONE_KEPT;
}
