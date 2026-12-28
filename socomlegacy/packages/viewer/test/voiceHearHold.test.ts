import { describe, expect, it } from 'vitest';
import {
  isBluetoothMicLabel, micHoldFor, outputGroupOf, VOICE_BLUETOOTH_LABEL_ADAPTATION, VOICE_CALL_PROFILE_RATE_MAX_ADAPTATION, VOICE_HEAR_WITHOUT_HEADSET_OWNER,
  VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION, VOICE_MIC_HOLD_MATCH_OWNER,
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

/**
 * BT-MIC-HOLD (2026-12-21; product track, a browser adaptation with no original): a real headset's reading, the one H137
 * still owed. A Beats Solo 4 on Windows 10 in Microsoft Edge 159 (Chromium 159), opened with the game's constraints,
 * names its microphone `Default - Headset (Beats Solo 4 Hands-Free AG Audio) (Bluetooth)` and tells 48 000 Hz (8 000 with
 * the processing off); the listener heard nothing of the page's sound for as long as the microphone was open, and the
 * sound came back when it was let go. So the rate test above cannot see such a mic, and its name can.
 */
const MEASURED_BEATS = 'Default - Headset (Beats Solo 4 Hands-Free AG Audio) (Bluetooth)';

describe('BT-MIC-HOLD: micHoldFor -- a microphone the browser names as Bluetooth is let go soon after the talk', () => {
  it('RED: the measured headset -- 48 kHz told, a group of its own, its name says Bluetooth: bluetooth, not the match', () => {
    expect(micHoldFor({ rate: 48_000, micGroup: 'bt', outGroup: 'spk', label: MEASURED_BEATS })).toBe('bluetooth');
    expect(micHoldFor({ rate: 48_000, micGroup: null, outGroup: null, label: MEASURED_BEATS })).toBe('bluetooth');
  });
  it('the name decides before the rate and the group: a call-profile rate, a shared group or an untold rate is still bluetooth', () => {
    expect(micHoldFor({ rate: 8_000, micGroup: 'bt', outGroup: 'bt', label: MEASURED_BEATS })).toBe('bluetooth');
    expect(micHoldFor({ rate: null, micGroup: null, outGroup: null, label: MEASURED_BEATS })).toBe('bluetooth');
  });
  it("either mark is enough: the browser's own \"(Bluetooth)\", or Windows' hands-free endpoint name", () => {
    expect(micHoldFor({ rate: 48_000, micGroup: 'a', outGroup: 'b', label: 'AirPods Pro (Bluetooth)' })).toBe('bluetooth');
    expect(micHoldFor({ rate: 48_000, micGroup: 'a', outGroup: 'b', label: 'Headset (WH-1000XM4 Hands-Free AG Audio)' })).toBe('bluetooth');
    expect(micHoldFor({ rate: 48_000, micGroup: 'a', outGroup: 'b', label: 'headset (x hands-free ag audio) (bluetooth)' })).toBe('bluetooth');
  });
  it('a name that says neither is judged as before: the match, or the 60 s', () => {
    expect(micHoldFor({ rate: 48_000, micGroup: 'usb', outGroup: 'spk', label: 'Microphone (Blue Yeti) (046d:0ab7)' })).toBe('match');
    expect(micHoldFor({ rate: 48_000, micGroup: 'usb', outGroup: 'spk', label: 'Jabra Speak 510 Hands-Free (0b0e:0422)' })).toBe('match');
    expect(micHoldFor({ rate: 48_000, micGroup: 'usb', outGroup: 'spk', label: '' })).toBe('match');
    expect(micHoldFor({ rate: 48_000, micGroup: 'usb', outGroup: 'spk', label: null })).toBe('match');
    expect(micHoldFor({ rate: 16_000, micGroup: 'usb', outGroup: 'spk', label: 'Microphone (USB Audio)' })).toBe('timed');
    expect(micHoldFor({ rate: 48_000, micGroup: 'x', outGroup: 'x', label: 'Headset Microphone (USB Headset)' })).toBe('timed');
  });
  it("the measured machine's two other microphones, by the names Chrome 159 gave them: not Bluetooth -- judged as before", () => {
    const others = ['Microphone (Turtle Beach Recon 60P) (10f5:0300)', 'Headset Microphone (Wireless Controller) (054c:09cc)',
      'Default - Microphone (Turtle Beach Recon 60P) (10f5:0300)', 'Communications - Headset Microphone (Wireless Controller) (054c:09cc)'];
    for (const label of others) {
      expect(VOICE_BLUETOOTH_LABEL_ADAPTATION.test(label), label).toBe(false);
      expect(micHoldFor({ rate: 48_000, micGroup: 'own', outGroup: 'spk', label }), label).toBe('match');   // another device the output
      expect(micHoldFor({ rate: 48_000, micGroup: 'own', outGroup: 'own', label }), label).toBe('timed');   // its own headset the output: the 60 s
    }
  });
  it('its hold is 3 s (LATER 1623\'s first value), and the marks are the two read', () => {
    expect(VOICE_MIC_HOLD_BLUETOOTH_ADAPTATION).toBe(3_000);
    expect(VOICE_BLUETOOTH_LABEL_ADAPTATION.test(MEASURED_BEATS)).toBe(true);
    expect(VOICE_BLUETOOTH_LABEL_ADAPTATION.test('Microphone Array (Realtek(R) Audio)')).toBe(false);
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

describe('B308: isBluetoothMicLabel -- the suffix desktop Chromium puts on a Bluetooth microphone\'s label', () => {
  it('true for a label that ends in it, the system default\'s form too', () => {
    expect(isBluetoothMicLabel('Headset (Example) (Bluetooth)')).toBe(true);
    expect(isBluetoothMicLabel('Default - Headset (Example) (Bluetooth)')).toBe(true);
  });
  it('false for a USB microphone, a name that only holds the word, and an empty or untold label', () => {
    expect(isBluetoothMicLabel('USB Audio (1234:5678)')).toBe(false);
    expect(isBluetoothMicLabel('Bluetooth Speaker Mic')).toBe(false);
    expect(isBluetoothMicLabel('')).toBe(false);
    expect(isBluetoothMicLabel(undefined)).toBe(false);
  });
});
