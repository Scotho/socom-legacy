/**
 * OT.R187 and OT.R188 (the owner, in the main controller's seat, 2026-12-03T03:26:49Z, R449; product track, BROWSER
 * ADAPTATIONS -- the console's microphone was always live and its "no headset, no voice" had no browser to refuse it):
 * two of the owner's departures for live voice, each behind a named constant that is the way back.
 */

/**
 * OT.R187 -- a page whose microphone was never granted (refused at the first open, or the permission denied at the
 * mount) STILL HEARS the room; it still cannot talk, and its line says so (`./headset` `noMicHear`). The owner's words:
 * "Yes, let them hear (Recommended)". The PS2's "no headset, no voice" (W20.R15) is set aside for listening only. Not
 * reached: a browser without Opus (it cannot decode) and My voice turned off (still voice off). False is the way back.
 */
export const VOICE_HEAR_WITHOUT_HEADSET_OWNER = true;

/**
 * OT.R188 -- the microphone held for the MATCH once opened, except one that looks like a Bluetooth headset's call-profile
 * mic (`micHoldFor`), which keeps the 60 s hold (`./voiceClient` `VOICE_MIC_HOLD_ADAPTATION`, R145) so LATER 1623's sound
 * loss is not brought back for it (BT-MIC-HOLD, 2026-12-21: a mic NAMED as Bluetooth is let go after 3 s instead,
 * `VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION` below). The owner's words: "Switch now, untested". THE RISK, SAID: a Bluetooth
 * mic misread as
 * wired gets LATER 1623's loss back (the game's stereo lost while the mic is held); a wired one misread as Bluetooth keeps
 * today's 60 s, no worse. The two real-headset readings are still owed (H137: the rate each mic tells, whether a
 * Bluetooth mic shares its output's device group). False is the way back (the 60 s for every mic).
 */
export const VOICE_MIC_HOLD_MATCH_OWNER = true;

/**
 * OT.R188: the highest capture rate a Bluetooth call profile gives (HFP: 8 kHz narrowband, 16 kHz wideband); a USB or
 * built-in mic opens at 44.1 or 48 kHz. Reading, pending a headset (H137): the rate the track's `getSettings()` tells.
 */
export const VOICE_CALL_PROFILE_RATE_MAX_ADAPTATION = 16_000;

/**
 * BT-MIC-HOLD (2026-12-21; PRODUCT track, **a browser adaptation with no original**; a departure from OT.R188's 60 s for
 * the mic it names, the owner's to confirm): what in a microphone's name says it is a Bluetooth headset's. MEASURED, one
 * headset, one machine, by a person (H137's owed reading): a Beats Solo 4 on Windows 10 in Microsoft Edge 159 (Chromium
 * 159), opened with the game's constraints (`../gameMicrophone`), is named
 * `Default - Headset (Beats Solo 4 Hands-Free AG Audio) (Bluetooth)` and tells 48 000 Hz (8 000 with the processing
 * off), so `VOICE_CALL_PROFILE_RATE_MAX_ADAPTATION`'s test never sees it; the page's sound was silent to the listener for
 * as long as the microphone was open and came back when it was let go, while the output context stayed `running` with no
 * `devicechange` -- nothing else on the page tells it. H137's second reading, the same machine in Chrome 159, two runs
 * 40 minutes apart: the microphone's `groupId` was the hands-free OUTPUT's in one (the default, stereo output's differed,
 * so `micHoldFor`'s group test said the match) and the default STEREO output's in the next (the 60 s) -- the group does
 * not tell this headset the same way twice. Two marks, either enough: the browser's own `(Bluetooth)` after
 * the name, and Windows' hands-free endpoint name `Hands-Free AG Audio` (Chrome 159 names it the same). NOT measured:
 * Windows 11, macOS, Firefox (whose names carry no `(Bluetooth)`), a second headset, a Windows in another language.
 */
export const VOICE_BLUETOOTH_LABEL_ADAPTATION = /\bbluetooth\b|hands-free ag audio/i;

/**
 * BT-MIC-HOLD: how long, ms, a microphone named as Bluetooth (`VOICE_BLUETOOTH_LABEL_ADAPTATION`) stays open after a
 * talk: 3 s, LATER 1623's first value (v0.4.33), in place of the 60 s -- on such a headset every second the microphone is
 * open is a second without the game's sound. A press inside it finds the microphone open; one after it opens it again
 * and waits for that open (R145's cost, said there: a profile flip and a late first word at each such press). The sound
 * is still lost WHILE the player talks: no page can change that for a headset's own microphone. TRIED on the measured
 * headset, two machines in one room, by a person (2026-12-22): at 3 s the sound was back about 3 s after the talk and
 * every talk reached the room whole (the room's log: 10 of 10 talks, every frame relayed); at 1 s every talk still
 * reached it (13 of 13) but was "more spotty" to the talker -- each press past the hold opens the microphone again and
 * loses about a second of its start; 2 s tried; 3 s kept.
 */
export const VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION = 3_000;

/**
 * What the page can tell of the held mic (H137's two signals, and its name): its track's rate, its device group, the
 * output's group.
 */
export interface MicSignals {
  /** The mic track's `getSettings().sampleRate`; null where the browser does not tell it (Firefox). */
  rate: number | null;
  /** The mic track's `getSettings().groupId`; null where none. */
  micGroup: string | null;
  /** The default output's `groupId` (`outputGroupOf`); null where none. */
  outGroup: string | null;
  /** BT-MIC-HOLD: the mic track's `label` (the device's name as the browser tells it); absent, null or '' where none. */
  label?: string | null;
}

/** How long the held mic is kept after a talk: the match, the 60 s, or a named Bluetooth mic's 3 s (`micHoldFor`). */
export type MicHoldClass = 'match' | 'timed' | 'bluetooth';

/**
 * BT-MIC-HOLD: 'bluetooth' -- let go `VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION` after the talk -- for a mic whose name says so
 * (`VOICE_BLUETOOTH_LABEL_ADAPTATION`), whatever its rate and group: the name is the one signal measured on a headset.
 * Else OT.R188, as it was: 'match' -- held for the match -- for a mic whose rate is told and above the call-profile bound
 * and that is not the output's own device; else 'timed' (the 60 s). A rate the browser does not tell is uncertain: timed.
 */
export function micHoldFor(m: MicSignals): MicHoldClass {
  if (m.label && VOICE_BLUETOOTH_LABEL_ADAPTATION.test(m.label)) return 'bluetooth';
  if (m.rate === null || m.rate <= VOICE_CALL_PROFILE_RATE_MAX_ADAPTATION) return 'timed';
  if (m.micGroup && m.outGroup && m.micGroup === m.outGroup) return 'timed';
  return 'match';
}

/**
 * B308 (a browser adaptation: the console had no such switch): what desktop Chromium puts at the end of a Bluetooth
 * microphone's label. Read in Chromium's source on 2026-12-22, not seen on a real headset (H137): Windows,
 * `media/audio/win/device_enumeration_win.cc` `GetDeviceSuffixWin`; macOS, `media/audio/mac/core_audio_util_mac.cc`
 * `GetDeviceLabel` (its "Bluetooth LE" is another suffix, not taken for this one). A browser that adds none is not told.
 */
export const VOICE_BLUETOOTH_LABEL_SUFFIX_ADAPTATION = ' (Bluetooth)';

/** B308: whether a microphone track's label says Bluetooth; false for an empty or untold one. */
export function isBluetoothMicLabel(label: string | undefined): boolean {
  return label?.endsWith(VOICE_BLUETOOTH_LABEL_SUFFIX_ADAPTATION) ?? false;
}

/** OT.R188: the default output's device group (`enumerateDevices`' `audiooutput` 'default' entry); null where none. */
export function outputGroupOf(devices: readonly { kind: string; deviceId: string; groupId: string }[]): string | null {
  const out = devices.find((x) => x.kind === 'audiooutput' && x.deviceId === 'default');
  return out?.groupId ? out.groupId : null;
}
