/**
 * Opus audio in its Ogg wrapping, for a project sound's `.forgeasset` (a browser adaptation, no original). The Forge's
 * owner (crispy, OT.R112), 2026-12-19: "Use Opus" -- the open, royalty-free codec of the web (WebRTC, WebM). The
 * browser's own encoder (WebCodecs `AudioEncoder`) gives bare packets; they are put in Ogg pages here, as RFC 7845
 * lays out (an `OpusHead` page, an `OpusTags` page, then the audio, each page's granule the samples at 48 kHz done by
 * its end, the last page's the sound's own end), so any player and the browser's own decoder (`decodeAudioData`) read
 * the file. The pages are RFC 3533's; a packet's length in samples is read off its head byte (RFC 6716 3.1).
 */

/** Opus's own clock: every granule and length here counts samples at 48 kHz. */
export const OPUS_RATE = 48_000;
/**
 * The decoder's warm-up an encoder's packets start with, in samples at 48 kHz, where the browser's encoder does not say
 * its own (its `decoderConfig.description`, an `OpusHead`): libopus's look-ahead at 48 kHz, 312 (6.5 ms).
 */
export const OPUS_PRE_SKIP_ADAPTATION = 312;

export interface OpusHead { channels: number; preSkip: number; inputRate: number }
/** Bare Opus packets, each with its length in samples at 48 kHz, and the stream's head. */
export interface OpusStream { head: OpusHead; packets: { data: Uint8Array; samples: number }[] }

/** A packet's samples at 48 kHz: its frame size (its config) times its frame count (its code). 0 for no packet. */
export function opusPacketSamples(packet: Uint8Array): number {
  if (!packet.length) return 0;
  const toc = packet[0]!;
  const config = toc >> 3;
  // SILK 10/20/40/60 ms (configs 0-11), hybrid 10/20 ms (12-15), CELT 2.5/5/10/20 ms (16-31).
  const ms = config < 12 ? [10, 20, 40, 60][config % 4]! : config < 16 ? [10, 20][config % 2]! : [2.5, 5, 10, 20][config % 4]!;
  const code = toc & 3;
  const frames = code === 0 ? 1 : code < 3 ? 2 : packet.length > 1 ? packet[1]! & 0x3f : 0;
  return Math.round(frames * ms * 48);
}

/** Ogg's page checksum: CRC-32, polynomial 0x04C11DB7, not reflected, from 0. */
const CRC_TABLE = ((): Uint32Array => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();
const oggCrc = (b: Uint8Array): number => {
  let crc = 0;
  for (let i = 0; i < b.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ b[i]!) & 0xff]!) >>> 0;
  return crc >>> 0;
};

/** The laces a packet takes: a 255 for each whole 255 bytes, then what is left (a 0 when nothing is). */
const lacesOf = (n: number): number[] => [...new Array<number>(Math.floor(n / 255)).fill(255), n % 255];

const ascii = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));

function page(flags: number, granule: number, serial: number, seq: number, packets: readonly Uint8Array[]): Uint8Array {
  const laces = packets.flatMap((p) => lacesOf(p.length));
  const body = packets.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(27 + laces.length + body);
  const v = new DataView(out.buffer);
  out.set(ascii('OggS'), 0);
  out[4] = 0;                                                    // version
  out[5] = flags;                                                // 1 continued, 2 first, 4 last
  v.setUint32(6, granule % 0x1_0000_0000, true);
  v.setUint32(10, Math.floor(granule / 0x1_0000_0000), true);
  v.setUint32(14, serial, true);
  v.setUint32(18, seq, true);
  out[26] = laces.length;
  out.set(laces, 27);
  let o = 27 + laces.length;
  for (const p of packets) { out.set(p, o); o += p.length; }
  v.setUint32(22, oggCrc(out), true);
  return out;
}

/** The stream's serial number (any is valid; one fixed, so the same sound writes the same bytes): "PRJT". */
const SERIAL = 0x544a5250;

/**
 * Bare Opus packets as an Ogg Opus file: its head and tags each on a page of its own, the packets after, pages closed
 * before 255 laces, each page's granule the pre-skip and the samples done by its end -- the last page's `samples` past
 * the pre-skip, so a decoder stops at the sound's own end, not the last packet's padding.
 */
export function writeOggOpus(stream: OpusStream, samples: number): Uint8Array {
  const { head } = stream;
  const opusHead = new Uint8Array(19);
  const hv = new DataView(opusHead.buffer);
  opusHead.set(ascii('OpusHead'), 0);
  opusHead[8] = 1;                                               // version
  opusHead[9] = head.channels;
  hv.setUint16(10, head.preSkip, true);
  hv.setUint32(12, head.inputRate, true);
  hv.setInt16(16, 0, true);                                      // output gain
  opusHead[18] = 0;                                              // mapping family 0: mono or stereo
  const vendor = ascii('SOCOM Legacy Forge');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  const tv = new DataView(tags.buffer);
  tags.set(ascii('OpusTags'), 0);
  tv.setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  tv.setUint32(12 + vendor.length, 0, true);                     // no comments
  const pages: Uint8Array[] = [page(0x02, 0, SERIAL, 0, [opusHead]), page(0, 0, SERIAL, 1, [tags])];
  const end = head.preSkip + samples;
  let done = 0, seq = 2, group: Uint8Array[] = [], laces = 0;
  const close = (last: boolean): void => {
    pages.push(page(last ? 0x04 : 0, last ? end : Math.min(head.preSkip + done, end), SERIAL, seq++, group));
    group = []; laces = 0;
  };
  stream.packets.forEach((p, i) => {
    const n = lacesOf(p.data.length).length;
    if (laces + n > 255) close(false);
    group.push(p.data); laces += n; done += p.samples;
    if (i === stream.packets.length - 1) close(true);
  });
  if (!stream.packets.length) close(true);
  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of pages) { out.set(p, o); o += p.length; }
  return out;
}

/** An Ogg Opus file read back: its head, its audio packets, its last granule, and each page's flags and counts; null when it is not one, or a page's checksum fails. */
export function readOggOpus(bytes: Uint8Array): { head: OpusHead; packets: Uint8Array[]; granule: number; pages: { flags: number; laces: number; packets: number }[] } | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const all: Uint8Array[] = [];
  const pages: { flags: number; laces: number; packets: number }[] = [];
  let at = 0, granule = 0, open: Uint8Array[] = [];
  while (at < bytes.length) {
    if (at + 27 > bytes.length || bytes[at] !== 0x4f || bytes[at + 1] !== 0x67 || bytes[at + 2] !== 0x67 || bytes[at + 3] !== 0x53) return null;
    const n = bytes[at + 26]!;
    const laces = bytes.subarray(at + 27, at + 27 + n);
    const size = 27 + n + laces.reduce((s, l) => s + l, 0);
    if (laces.length !== n || at + size > bytes.length) return null;
    const copy = bytes.slice(at, at + size);
    new DataView(copy.buffer).setUint32(22, 0, true);
    if (oggCrc(copy) !== v.getUint32(at + 22, true)) return null;
    granule = v.getUint32(at + 6, true) + v.getUint32(at + 10, true) * 0x1_0000_0000;
    let o = at + 27 + n, count = 0;
    for (const l of laces) {
      open.push(bytes.subarray(o, o + l)); o += l;
      if (l < 255) {
        const len = open.reduce((s, p) => s + p.length, 0);
        const p = new Uint8Array(len);
        let w = 0;
        for (const part of open) { p.set(part, w); w += part.length; }
        all.push(p); open = []; count++;
      }
    }
    pages.push({ flags: bytes[at + 5]!, laces: n, packets: count });
    at += size;
  }
  const headBytes = all[0];
  if (!headBytes || headBytes.length < 19 || String.fromCharCode(...headBytes.subarray(0, 8)) !== 'OpusHead') return null;
  const hv = new DataView(headBytes.buffer, headBytes.byteOffset, headBytes.byteLength);
  const head = { channels: headBytes[9]!, preSkip: hv.getUint16(10, true), inputRate: hv.getUint32(12, true) };
  return { head, packets: all.slice(2), granule, pages };
}

type WebAudioEncoder = {
  configure(c: object): void; encode(d: unknown): void; flush(): Promise<void>; close(): void;
};
type EncoderClass = {
  new (init: { output: (chunk: { byteLength: number; copyTo(d: Uint8Array): void }, meta?: { decoderConfig?: { description?: BufferSource } }) => void; error: (e: unknown) => void }): WebAudioEncoder;
  isConfigSupported(c: object): Promise<{ supported?: boolean }>;
};
type AudioDataClass = new (init: { format: 'f32'; sampleRate: number; numberOfFrames: number; numberOfChannels: number; timestamp: number; data: Float32Array }) => { close(): void };

/** The pre-skip an encoder's `OpusHead` description names, or null. */
const preSkipOf = (d: BufferSource): number | null => {
  const b = d instanceof Uint8Array ? d : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d);
  return b.length >= 12 && String.fromCharCode(...b.subarray(0, 8)) === 'OpusHead' ? b[10]! | (b[11]! << 8) : null;
};

/**
 * 16-bit mono at `rate` as Opus packets at `bitrate`, by the browser's own encoder (WebCodecs); null where the browser
 * has none for Opus, or it fails.
 */
export async function encodeOpusPackets(pcm: Int16Array, rate: number, bitrate: number): Promise<OpusStream | null> {
  const g = globalThis as { AudioEncoder?: EncoderClass; AudioData?: AudioDataClass };
  const Encoder = g.AudioEncoder, Data = g.AudioData;
  if (!Encoder || !Data) return null;
  const config = { codec: 'opus', sampleRate: rate, numberOfChannels: 1, bitrate };
  try { if (!(await Encoder.isConfigSupported(config)).supported) return null; } catch { return null; }
  const packets: OpusStream['packets'] = [];
  let preSkip = OPUS_PRE_SKIP_ADAPTATION, failed = false;
  const encoder = new Encoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, samples: opusPacketSamples(data) });
      const desc = meta?.decoderConfig?.description;
      if (desc) preSkip = preSkipOf(desc) ?? preSkip;
    },
    error: () => { failed = true; },
  });
  try {
    encoder.configure(config);
    const f32 = Float32Array.from(pcm, (s) => s / 32768);
    for (let at = 0; at < f32.length; at += rate) {
      const part = f32.slice(at, at + rate);
      const frame = new Data({ format: 'f32', sampleRate: rate, numberOfFrames: part.length, numberOfChannels: 1, timestamp: Math.round((at * 1e6) / rate), data: part });
      encoder.encode(frame);
      frame.close();
    }
    await encoder.flush();
  } catch { failed = true; }
  finally { try { encoder.close(); } catch { /* closed */ } }
  return failed || !packets.length ? null : { head: { channels: 1, preSkip, inputRate: rate }, packets };
}
