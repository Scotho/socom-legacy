import { expect, it } from 'vitest';
import type { PadLike } from '../src/gamepad';
import { PRESSURE_PAD_ID } from '../src/pressurePad';
import { pressureConnectAbsent, pressureOnWindows, pressurePadKind } from '../src/pressureDetect';

/**
 * DS3-PRESSURE (c) (product track; a browser adaptation, OT.R28 -- nothing of the game): why the Connect row is absent
 * while a pad is present -- no WebHID (Firefox, Safari), or a DualShock 3 that a driver shows as an XInput or DS4 pad (no
 * 054c:0268 in its id). Conservative: only an XInput / Xbox 360 or a DualShock 4 id counts as a possibly wrapped DS3.
 */
const p = (id: string): PadLike => ({ id, index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: [] });
const HID = { hid: {} };
const NO_HID = {};
const DS3_CHROME = 'Sony PLAYSTATION(R)3 Controller (STANDARD GAMEPAD Vendor: 054c Product: 0268)';
const DS3_FIREFOX = '054c-0268-Sony PLAYSTATION(R)3 Controller';
const XINPUT = 'Xbox 360 Controller (XInput STANDARD GAMEPAD)';
const X360_IDS = 'Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)';
// DS3-SXS: DsHidMini's XInput mode (its default) as measured on the owner's host, 2026-11-28: an Xbox id, 045e:02ff.
const DSHIDMINI_XINPUT = 'Controller (XBOX 360 For Windows) (STANDARD GAMEPAD Vendor: 045e Product: 02ff)';
const DSHIDMINI_XINPUT_BARE = 'HID-compliant game controller (Vendor: 045e Product: 02ff)';
const DS4 = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 05c4)';
const DS4_V2 = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)';
const DUALSENSE = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)';
const GENERIC = 'USB Gamepad (Vendor: 0079 Product: 0006)';

it('no pad: nothing to say', () => {
  expect(pressureConnectAbsent([], NO_HID)).toBeNull();
  expect(pressureConnectAbsent([], HID)).toBeNull();
});

it('no WebHID (Firefox, Safari) with a pad present: no-webhid', () => {
  expect(pressureConnectAbsent([p(DS3_FIREFOX)], NO_HID)).toBe('no-webhid');
  expect(pressureConnectAbsent([p(XINPUT)], NO_HID)).toBe('no-webhid');
});

it('WebHID with a DS3 listed: the row is offered, nothing to say', () => {
  expect(pressureConnectAbsent([p(DS3_CHROME)], HID)).toBeNull();
});

it('WebHID, an XInput / Xbox 360 or a DS4 id and no DS3: wrapped (a driver may be showing a DS3 as another pad)', () => {
  for (const id of [XINPUT, X360_IDS, DS4, DS4_V2, DSHIDMINI_XINPUT, DSHIDMINI_XINPUT_BARE]) expect(pressureConnectAbsent([p(id)], HID)).toBe('wrapped');
});

it('WebHID and another pad (DualSense, a generic pad, the WebHID reader\'s own pad): nothing to say', () => {
  for (const id of [DUALSENSE, GENERIC, PRESSURE_PAD_ID]) expect(pressureConnectAbsent([p(id)], HID)).toBeNull();
});

it('DS3-SXS: Windows from userAgentData, else from the user agent; anything else is not Windows', () => {
  expect(pressureOnWindows({ userAgentData: { platform: 'Windows' }, userAgent: 'x' })).toBe(true);
  expect(pressureOnWindows({ userAgentData: { platform: 'macOS' }, userAgent: 'Windows NT 10.0' })).toBe(false);
  expect(pressureOnWindows({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131' })).toBe(true);
  expect(pressureOnWindows({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131' })).toBe(false);
  expect(pressureOnWindows({ userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/131' })).toBe(false);
  expect(pressureOnWindows(undefined)).toBe(false);
});

it("DS3-SXS: what a Gamepad API id looks like -- a DS3 (SXS keeps Sony's identity), an XInput pad, a DS4, or none", () => {
  expect(pressurePadKind(DS3_CHROME)).toBe('ds3');
  expect(pressurePadKind(DS3_FIREFOX)).toBe('ds3');
  for (const id of [XINPUT, X360_IDS, DSHIDMINI_XINPUT, DSHIDMINI_XINPUT_BARE]) expect(pressurePadKind(id)).toBe('xinput');
  for (const id of [DS4, DS4_V2]) expect(pressurePadKind(id)).toBe('ds4');
  for (const id of [DUALSENSE, GENERIC, PRESSURE_PAD_ID]) expect(pressurePadKind(id)).toBeNull();
});
