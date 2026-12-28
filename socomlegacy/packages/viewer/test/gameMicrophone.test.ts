// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getGameMicrophone, requestGameMicrophone, MIC_DEVICE_KEY, MIC_ENABLED_KEY } from '../src/gameMicrophone';

/**
 * The owner, 2026-10-04: "also please make sure the game retains controller and mic settings as the setup implies". No
 * voice capture exists yet (push-to-talk is SVC-20b); `getGameMicrophone` is the one place it will take its microphone
 * from: the setup page's device (`MIC_DEVICE_KEY`), the default device when that one is gone, nothing when the player
 * turned the microphone off (`MIC_ENABLED_KEY`). It opens nothing until called.
 */
type Constraints = { video: boolean; audio: { deviceId?: { exact: string } } };
function fakeMedia(devices: string[], deny = false) {
  const asked: (string | undefined)[] = [];
  const stream = { id: 'stream', getTracks: () => [] } as unknown as MediaStream;
  const media = {
    getUserMedia: vi.fn(async (c: Constraints) => {
      asked.push(c.audio.deviceId?.exact);
      if (deny) throw new DOMException('Denied', 'NotAllowedError');
      const id = c.audio.deviceId?.exact;
      if (id && !devices.includes(id)) throw new DOMException('gone', 'OverconstrainedError');
      return stream;
    }),
  } as unknown as MediaDevices;
  return { media, asked, stream };
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe('getGameMicrophone: the setup page\'s microphone, the game\'s one source of voice', () => {
  it('the saved device is the one opened', async () => {
    localStorage.setItem(MIC_DEVICE_KEY, 'headset');
    const f = fakeMedia(['headset', 'phone']);
    expect(await getGameMicrophone(f.media)).toBe(f.stream);
    expect(f.asked).toEqual(['headset']);
  });
  it('a saved device that is gone falls back to the default device', async () => {
    localStorage.setItem(MIC_DEVICE_KEY, 'unplugged');
    const f = fakeMedia(['phone']);
    expect(await getGameMicrophone(f.media)).toBe(f.stream);
    expect(f.asked).toEqual(['unplugged', undefined]);
  });
  it('System default (no saved device) asks for the default', async () => {
    const f = fakeMedia([]);
    expect(await getGameMicrophone(f.media)).toBe(f.stream);
    expect(f.asked).toEqual([undefined]);
  });
  it('the microphone turned off: null, and nothing is opened', async () => {
    localStorage.setItem(MIC_ENABLED_KEY, 'off');
    const f = fakeMedia(['phone']);
    expect(await getGameMicrophone(f.media)).toBeNull();
    expect(f.media.getUserMedia).not.toHaveBeenCalled();
  });
  it('permission refused, or no capture at all: null', async () => {
    expect(await getGameMicrophone(fakeMedia([], true).media)).toBeNull();
    expect(await getGameMicrophone(undefined)).toBeNull();
  });
});

describe('requestGameMicrophone: recoverable browser device errors retain their cause for talk', () => {
  for (const name of ['NotFoundError', 'NotReadableError', 'AbortError']) {
    it(`${name} can be retried explicitly, while the setup API still returns null`, async () => {
      const error = new DOMException('Device unavailable', name);
      const media = { getUserMedia: vi.fn().mockRejectedValue(error) } as unknown as MediaDevices;
      await expect(requestGameMicrophone(media)).rejects.toBe(error);
      expect(media.getUserMedia).toHaveBeenCalledTimes(1);
      expect(await getGameMicrophone(media)).toBeNull();
      const stream = fakeMedia([]).stream;
      vi.mocked(media.getUserMedia).mockResolvedValue(stream);
      expect(await requestGameMicrophone(media)).toBe(stream);
    });
  }

  it('a saved missing device uses the default; a missing default reports a recoverable error', async () => {
    localStorage.setItem(MIC_DEVICE_KEY, 'removed');
    const missing = new DOMException('No device', 'NotFoundError');
    const media = { getUserMedia: vi.fn().mockRejectedValue(missing) } as unknown as MediaDevices;
    await expect(requestGameMicrophone(media)).rejects.toBe(missing);
    expect(media.getUserMedia).toHaveBeenCalledTimes(2);
    expect(vi.mocked(media.getUserMedia).mock.calls[0]![0]!.audio).toMatchObject({ deviceId: { exact: 'removed' } });
    expect(vi.mocked(media.getUserMedia).mock.calls[1]![0]!.audio).not.toHaveProperty('deviceId');
  });

  it('a saved busy device is not silently replaced by another microphone', async () => {
    localStorage.setItem(MIC_DEVICE_KEY, 'busy');
    const busy = new DOMException('Busy', 'NotReadableError');
    const media = { getUserMedia: vi.fn().mockRejectedValue(busy) } as unknown as MediaDevices;
    await expect(requestGameMicrophone(media)).rejects.toBe(busy);
    expect(media.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('denial, security failure, unavailable APIs and the switch off keep the null result', async () => {
    for (const name of ['NotAllowedError', 'SecurityError', 'NotSupportedError']) {
      const media = { getUserMedia: vi.fn().mockRejectedValue(new DOMException('Refused', name)) } as unknown as MediaDevices;
      expect(await requestGameMicrophone(media)).toBeNull();
    }
    expect(await requestGameMicrophone(undefined)).toBeNull();
    localStorage.setItem(MIC_ENABLED_KEY, 'off');
    const f = fakeMedia([]);
    expect(await requestGameMicrophone(f.media)).toBeNull();
    expect(f.media.getUserMedia).not.toHaveBeenCalled();
  });
});
