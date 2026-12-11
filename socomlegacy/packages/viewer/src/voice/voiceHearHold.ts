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
 * loss is not brought back for it. The owner's words: "Switch now, untested". THE RISK, SAID: a Bluetooth mic misread as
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

/** What the page can tell of the held mic (H137's two signals): its track's rate, its device group, the output's group. */
export interface MicSignals {
  /** The mic track's `getSettings().sampleRate`; null where the browser does not tell it (Firefox). */
  rate: number | null;
  /** The mic track's `getSettings().groupId`; null where none. */
  micGroup: string | null;
  /** The default output's `groupId` (`outputGroupOf`); null where none. */
  outGroup: string | null;
}

/**
 * OT.R188: 'match' -- held for the match -- for a mic whose rate is told and above the call-profile bound and that is not
 * the output's own device; else 'timed' (the 60 s). A rate the browser does not tell is uncertain: timed.
 */
export function micHoldFor(m: MicSignals): 'match' | 'timed' {
  if (m.rate === null || m.rate <= VOICE_CALL_PROFILE_RATE_MAX_ADAPTATION) return 'timed';
  if (m.micGroup && m.outGroup && m.micGroup === m.outGroup) return 'timed';
  return 'match';
}

/** OT.R188: the default output's device group (`enumerateDevices`' `audiooutput` 'default' entry); null where none. */
export function outputGroupOf(devices: readonly { kind: string; deviceId: string; groupId: string }[]): string | null {
  const out = devices.find((x) => x.kind === 'audiooutput' && x.deviceId === 'default');
  return out?.groupId ? out.groupId : null;
}
