import { describe, expect, it } from 'vitest';
import {
  micHoldFor, outputGroupOf, VOICE_CALL_PROFILE_RATE_MAX_ADAPTATION, VOICE_HEAR_WITHOUT_HEADSET_OWNER, VOICE_MIC_HOLD_MATCH_OWNER,
} from '../src/voice/voiceHearHold';

/**
 * OT.R187 / OT.R188 (the owner, 2026-12-03T03:26:49Z, R449; product track, browser adaptations): the two owner switches
 * and the match hold's call-profile test. "Yes, let them hear (Recommended)"; "Switch now, untested".
 */
describe('OT.R187 / OT.R188: the owner switches', () => {
  it('both on, by his word; the call-profile bound is 16 kHz', () => {
    expect(VOICE_HEAR_WITHOUT_HEADSET_OWNER).toBe(true);
    expect(VOICE_MIC_HOLD_MATCH_OWNER).toBe(true);
    expect(VOICE_CALL_PROFILE_RATE_MAX_ADAPTATION).toBe(16_000);
  });
});

describe('OT.R188: micHoldFor -- held for the match unless the mic looks like a Bluetooth call-profile one', () => {
  it('a wideband mic on its own device: the match', () => {
    expect(micHoldFor({ rate: 48_000, micGroup: 'usb', outGroup: 'speakers' })).toBe('match');
    expect(micHoldFor({ rate: 44_100, micGroup: null, outGroup: null })).toBe('match');
  });
  it('a capture rate of 16 kHz or lower (the call profile): timed', () => {
    expect(micHoldFor({ rate: 16_000, micGroup: 'bt', outGroup: 'speakers' })).toBe('timed');
    expect(micHoldFor({ rate: 8_000, micGroup: null, outGroup: null })).toBe('timed');
  });
  it("the mic sharing the output's device group: timed, whatever its rate", () => {
    expect(micHoldFor({ rate: 48_000, micGroup: 'bt', outGroup: 'bt' })).toBe('timed');
  });
  it('a rate the browser does not tell: timed (uncertain keeps the 60 s)', () => {
    expect(micHoldFor({ rate: null, micGroup: 'usb', outGroup: 'speakers' })).toBe('timed');
  });
});

describe("OT.R188: outputGroupOf -- the default output's device group", () => {
  it("the 'default' audiooutput's group, else null", () => {
    expect(outputGroupOf([
      { kind: 'audioinput', deviceId: 'default', groupId: 'mic' },
      { kind: 'audiooutput', deviceId: 'default', groupId: 'spk' },
      { kind: 'audiooutput', deviceId: 'x', groupId: 'other' },
    ])).toBe('spk');
    expect(outputGroupOf([{ kind: 'audiooutput', deviceId: 'x', groupId: '' }])).toBeNull();
    expect(outputGroupOf([])).toBeNull();
  });
});
