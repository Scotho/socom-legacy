import { describe, expect, it } from 'vitest';
import { OPUS_RATE, opusPacketSamples, readOggOpus, writeOggOpus, type OpusStream } from '../../src/forge/opusOgg';

/**
 * A project sound's Opus in its Ogg wrapping (RFC 7845, the pages of RFC 3533; the packets' own head byte, RFC 6716
 * 3.1): the Forge's owner (crispy, OT.R112), 2026-12-19: "Use Opus". The browser's encoder gives bare packets
 * (WebCodecs); the pages are written here, and read back by the same rules. No disc read.
 */

/** A stand-in Opus packet: a CELT 20 ms one-frame head byte (config 31, code 0), then `n` bytes. */
const packet = (n: number, fill: number): Uint8Array => { const p = new Uint8Array(1 + n).fill(fill); p[0] = (31 << 3) | 0; return p; };
const stream = (packets: Uint8Array[], preSkip = 312): OpusStream => ({ head: { channels: 1, preSkip, inputRate: OPUS_RATE }, packets: packets.map((data) => ({ data, samples: opusPacketSamples(data) })) });

describe('an Opus packet\'s length', () => {
  it('reads its samples at 48 kHz off its head byte: the frame size and the frame count', () => {
    expect(opusPacketSamples(Uint8Array.of(31 << 3))).toBe(960);                 // CELT 20 ms, one frame
    expect(opusPacketSamples(Uint8Array.of((28 << 3) | 1))).toBe(240);            // CELT 2.5 ms, two frames
    expect(opusPacketSamples(Uint8Array.of(1 << 3))).toBe(960);                   // SILK 20 ms
    expect(opusPacketSamples(Uint8Array.of(3 << 3))).toBe(2880);                  // SILK 60 ms
    expect(opusPacketSamples(Uint8Array.of((13 << 3) | 3, 3))).toBe(2880);        // hybrid 20 ms, three frames (code 3)
    expect(opusPacketSamples(new Uint8Array(0))).toBe(0);
  });
});

describe('Opus in Ogg pages', () => {
  it('writes the head and its tags each on a page of their own, then the packets, and reads them back', () => {
    const packets = [packet(40, 1), packet(300, 2), packet(509, 3), packet(10, 4)];
    const bytes = writeOggOpus(stream(packets), 3000);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('OggS');
    expect(bytes[5]).toBe(0x02);                                                  // the first page begins the stream
    const back = readOggOpus(bytes)!;
    expect(back).not.toBeNull();
    expect(back.head).toEqual({ channels: 1, preSkip: 312, inputRate: OPUS_RATE });
    expect(back.packets.map((p) => [...p])).toEqual(packets.map((p) => [...p]));
    expect(back.granule).toBe(312 + 3000);                                        // the sound's own end, not the last packet's
    expect(back.pages[0]!.packets).toBe(1);
    expect(back.pages[1]!.packets).toBe(1);
    expect(back.pages.at(-1)!.flags & 0x04).toBe(0x04);                           // the last page ends it
  });

  it('laces a packet of a whole number of 255s with a closing zero, and runs to more pages past 255 laces', () => {
    const packets = Array.from({ length: 300 }, (_, i) => packet(i === 7 ? 509 : 200, i & 0xff));   // 510 bytes: two 255s and a 0
    const back = readOggOpus(writeOggOpus(stream(packets), 300 * 960))!;
    expect(back.packets).toHaveLength(300);
    expect([...back.packets[7]!]).toEqual([...packets[7]!]);
    expect(back.pages.length).toBeGreaterThan(3);
    for (const p of back.pages) expect(p.laces).toBeLessThanOrEqual(255);
  });

  it('refuses a page whose checksum is not its bytes\'', () => {
    const bytes = writeOggOpus(stream([packet(40, 1)]), 960);
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
    expect(readOggOpus(bytes)).toBeNull();
    expect(readOggOpus(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('writes the same bytes for the same stream', () => {
    const s = stream([packet(40, 1), packet(41, 2)]);
    expect([...writeOggOpus(s, 1500)]).toEqual([...writeOggOpus(s, 1500)]);
  });
});
