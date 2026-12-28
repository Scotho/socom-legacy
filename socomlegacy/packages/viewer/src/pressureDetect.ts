import type { PadLike } from './gamepad';
import { PRESSURE_PAD_ID } from './pressurePad';

/**
 * PS2P (the owner, 2026-11-01, via seat 5d: "if you think feasible to auto-detect pressure sensitive controllers, and when
 * we do, default to the new separate mode we have with the two states bound"): which pads give their face buttons'
 * pressure. A browser adaptation (OT.R28), nothing of the game: what a pad does with it is the reader's
 * (`./controllerInput` `StancePress`, in both stance modes) and the stance is B193's lanes'.
 *
 * A pad is pressure-capable when either
 * - it is the WebHID 054c:0268 reader's pad (`./pressurePad`, Chromium only: WebHID is not in Firefox or Safari) and its
 *   Triangle reads strictly between its ends on `PRESSURE_HID_FRAMES` or more reports of one press -- the reader
 *   hands every pad of that USB identity the same pad, and a pressure byte that only ever reads 0 or 255 is a digital
 *   adapter's; or
 * - a Gamepad API pad of the standard mapping reads a face button (Cross, Circle, Square, Triangle: 0-3) strictly between
 *   `PRESSURE_FACE_LOW` and `PRESSURE_FACE_HIGH` -- the cheap check. L2 / R2 (6 / 7) are analog on nearly every pad and
 *   never count, nor does a pad of another mapping (its buttons' order is not known).
 * The detection is the pad's id's for the page's life (a pad back at another index is the same model).
 */
export const PRESSURE_FACE_LOW = 0.05;
export const PRESSURE_FACE_HIGH = 0.95;
export const PRESSURE_HID_FRAMES = 2;
/** The console's line when the auto default set SEPARATE (SEP-SHOW's `TOUCHPAD_CROUCH_TOAST`'s style). */
export const PRESSURE_SEPARATE_TOAST = 'Pressure controller: Crouch and Prone bound to Triangle';

const FACE = [0, 1, 2, 3] as const;
const TRIANGLE = 3;
const between = (v: number | undefined): boolean => v !== undefined && v > PRESSURE_FACE_LOW && v < PRESSURE_FACE_HIGH;

export class PressureDetector {
  private readonly found = new Set<string>();
  /** The WebHID pad's press under way: the last report seen (a report read by two readers is one) and its count. */
  private hidSeen: unknown = null;
  private hidFrames = 0;

  /** The pad is pressure-capable (seen so already). */
  capable(pad: PadLike | null | undefined): boolean { return !!pad && this.found.has(pad.id); }

  /** One read of `pad`: answers true on the read it is first found pressure-capable, false otherwise. */
  observe(pad: PadLike | null | undefined): boolean {
    if (!pad || this.found.has(pad.id) || pad.mapping !== 'standard') return false;
    let capable = false;
    if (pad.id === PRESSURE_PAD_ID) {
      if (pad === this.hidSeen) return false;
      this.hidSeen = pad;
      const v = pad.buttons[TRIANGLE]?.value ?? 0;
      if (v <= 0) this.hidFrames = 0;
      else if (v < 1) this.hidFrames += 1;
      capable = this.hidFrames >= PRESSURE_HID_FRAMES;
    } else capable = FACE.some((b) => between(pad.buttons[b]?.value));
    if (capable) this.found.add(pad.id);
    return capable;
  }

  /** Forgets every detection and the pending default (the tests'). */
  clear(): void { this.found.clear(); this.hidSeen = null; this.hidFrames = 0; pending = null; }
}

/** The page's one detector: the menus' reader and the match's share what was seen. */
export const pressureDetector = new PressureDetector();

let pending: PadLike | null = null;
/**
 * PS2P fold (seat 5d, 2026-11-01: "The mode must never change under the player in a match"): a pad first detected with
 * no Stance mode stored is only recorded here, by whichever reader saw it (the match's among them); the front end's
 * console applies it at its next frame (`./controllerInput` `applyPressureDefault`, `ConsoleController.remapFrame`).
 */
export function recordPressureDefault(pad: PadLike): void { pending = pad; }
/** The pad whose default waits for the menus, or null. */
export function pendingPressureDefault(): PadLike | null { return pending; }
/** Takes the pending default (it is applied or dropped once). */
export function takePressureDefault(): PadLike | null { const p = pending; pending = null; return p; }

/**
 * The Pressure controller setup's Connect is on offer for this pad (DS3-SXS UI: the Connect row became the one
 * "Pressure controller" row, always present; this still gates the Stance mode row's hints): WebHID is there (`navigator.hid`: Chromium) and
 * a connected Gamepad API pad names USB vendor 054c, product 0268 in its id (Chromium: "Vendor: 054c Product: 0268";
 * Firefox: "054c-0268-").
 */
export function pressureConnectOffered(pads: readonly PadLike[], nav: unknown = globalThis.navigator): boolean {
  if (!(nav as { hid?: unknown } | undefined)?.hid) return false;
  return pads.some((p) => p.id !== PRESSURE_PAD_ID && /054c/i.test(p.id) && /0268/.test(p.id));
}

/**
 * DS3-PRESSURE (c) (product track; a browser adaptation, OT.R28 -- nothing of the game): why the Connect row is absent
 * while a pad is present, or null. 'no-webhid': no `navigator.hid` (Firefox, Safari). 'wrapped': WebHID is there but no
 * pad names 054c:0268, and one reads as an XInput / Xbox pad (045e:028e or 045e:02ff, or "XInput" in its id:
 * `pressurePadKind`) or a DualShock 4 (054c:05c4 or 09cc) -- what DsHidMini's XInput and DS4Windows modes, ScpToolkit and
 * Steam Input show a DS3 as (DS3-SXS: 045e:02ff is DsHidMini's XInput mode, measured on the owner's host 2026-11-28). Kept
 * conservative: a DualSense or any other pad says nothing (a real XInput or DS4 pad gets a line that begins "If this is a
 * DualShock 3", `PRESSURE_ABSENT_WRAPPED`).
 */
export function pressureConnectAbsent(pads: readonly PadLike[], nav: unknown = globalThis.navigator): 'no-webhid' | 'wrapped' | null {
  const real = pads.filter((p) => p.id !== PRESSURE_PAD_ID);
  if (real.length === 0) return null;
  if (!(nav as { hid?: unknown } | undefined)?.hid) return 'no-webhid';
  if (pressureConnectOffered(real, nav)) return null;
  return real.some((p) => { const k = pressurePadKind(p.id); return k === 'xinput' || k === 'ds4'; }) ? 'wrapped' : null;
}

/**
 * DS3-SXS (product track; a browser adaptation, OT.R28 -- nothing of the game): what a Gamepad API pad's id looks like, for
 * the Connect row's lines and the Pressure controller setup's SXS check.
 * - `ds3`: names 054c:0268 (a DualShock 3; DsHidMini's SXS mode keeps Sony's identity -- the owner's pad, 2026-11-29 --
 *   and so does a DS3 on Windows' stock driver, which the reader then finds silent).
 * - `xinput`: "XInput" in its id, or 045e:028e (an Xbox 360 pad), or 045e:02ff -- DsHidMini's XInput mode (its default),
 *   measured on the owner's host 2026-11-28 (not the 7331:0002 DsHidMini's docs list).
 * - `ds4`: 054c:05c4 or 09cc, a DualShock 4 (DsHidMini's DS4Windows mode, or a real DS4).
 * - null: any other pad, and the WebHID reader's own.
 */
export type PressurePadKind = 'ds3' | 'xinput' | 'ds4';
export function pressurePadKind(id: string): PressurePadKind | null {
  if (id === PRESSURE_PAD_ID) return null;
  if (/054c/i.test(id) && /0268/.test(id)) return 'ds3';
  if (/xinput/i.test(id) || (/045e/i.test(id) && /028e|02ff/i.test(id))) return 'xinput';
  if (/054c/i.test(id) && /05c4|09cc/i.test(id)) return 'ds4';
  return null;
}

/**
 * DS3-SXS: the page runs on Windows -- `navigator.userAgentData.platform` where the browser gives it (Chromium), else the
 * user agent's "Windows". On Windows a wired DS3 is read only through DsHidMini's SXS mode: the stock driver refuses the
 * wake from user mode (the owner's pad, 2026-11-28, err 87; research 373). Words only.
 */
export function pressureOnWindows(nav: unknown = globalThis.navigator): boolean {
  const n = nav as { userAgentData?: { platform?: string }; userAgent?: string } | undefined;
  const platform = n?.userAgentData?.platform;
  if (typeof platform === 'string' && platform !== '') return /^windows$/i.test(platform);
  return /Windows/.test(n?.userAgent ?? '');
}
