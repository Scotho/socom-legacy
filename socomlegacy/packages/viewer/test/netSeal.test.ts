import { describe, expect, it } from 'vitest';
import { decodeSnapshot, encodeSnapshot } from '../src/net/codec';
import { Frame } from '../src/net/protocol';
import { SEAL_NONCE_HEX_LENGTH, sealFrame, sealKey, unsealFrame } from '../src/net/seal';

/**
 * THE SNAPSHOT SEAL (`../src/net/seal`; a BROWSER ADAPTATION of the port's own WebSocket wire, with no original; the
 * product track, the owner's request of 2026-12-05). It is OBFUSCATION, NOT CRYPTOGRAPHY: a tool written against the
 * clear snapshot frame reads nothing from a sealed one until its author follows the page's own code. It hides nothing
 * from a page that runs our code; only the fog of war removes information. Written blind (R589): no run on the host
 * that wrote it.
 */

const NONCE = '0123456789abcdef0011223344556677';
const OTHER = 'fedcba98765432100f1e2d3c4b5a6978';

/** A clear frame of `body` bytes after its type byte (a snapshot's type, the body a pattern). */
function clearFrame(body: number): Uint8Array {
  const f = new Uint8Array(body + 1);
  f[0] = Frame.Snapshot;
  for (let i = 1; i < f.length; i++) f[i] = (i * 37 + 11) & 255;
  return f;
}

describe('sealKey: the welcome\'s nonce, four u32 words', () => {
  it('takes exactly 32 hex characters', () => {
    expect(SEAL_NONCE_HEX_LENGTH).toBe(32);
    const key = sealKey(NONCE);
    expect(key).not.toBeNull();
    expect(key!.length).toBe(4);
    expect(Array.from(key!)).toEqual([0x01234567, 0x89abcdef, 0x00112233, 0x44556677]);
  });

  it('is null for a nonce of another length or with a character that is not hex', () => {
    for (const bad of ['', '0123', NONCE.slice(1), `${NONCE}0`, `${NONCE.slice(0, 31)}g`, `${NONCE.slice(0, 31)} `, 'x'.repeat(32)]) {
      expect(sealKey(bad)).toBeNull();
    }
    expect(sealKey(42 as unknown as string)).toBeNull();
  });
});

describe('sealFrame / unsealFrame: a round trip', () => {
  const key = sealKey(NONCE)!;

  it('gives the clear frame back, for a frame of 0, 1, 5, 57 and 1000 body bytes', () => {
    for (const body of [0, 1, 5, 57, 1000]) {
      const clear = clearFrame(body);
      const sealed = sealFrame(key, 7, clear);
      expect(sealed[0]).toBe(Frame.Sealed);
      expect(sealed.byteLength).toBe(clear.byteLength + 5);
      expect(Array.from(sealed.subarray(1, 5))).toEqual([7, 0, 0, 0]);          // the iv, little-endian
      const back = unsealFrame(key, sealed);
      expect(back).not.toBeNull();
      expect(Array.from(back!)).toEqual(Array.from(clear));
    }
  });

  it('the sealed body is not the clear frame, and two ivs give different bytes', () => {
    const clear = clearFrame(57);
    const a = sealFrame(key, 1, clear), b = sealFrame(key, 2, clear);
    expect(Array.from(a.subarray(5))).not.toEqual(Array.from(clear));
    expect(Array.from(a.subarray(5))).not.toEqual(Array.from(b.subarray(5)));
    expect(Array.from(unsealFrame(key, b)!)).toEqual(Array.from(clear));
  });

  it('is deterministic: the same key, iv and frame give the same bytes', () => {
    const clear = clearFrame(57);
    expect(Array.from(sealFrame(key, 0xdeadbeef, clear))).toEqual(Array.from(sealFrame(key, 0xdeadbeef, clear)));
    expect(Array.from(sealFrame(key, 0xdeadbeef, clear).subarray(1, 5))).toEqual([0xef, 0xbe, 0xad, 0xde]);
  });

  it('a wrong key does not give the clear frame', () => {
    const clear = clearFrame(57);
    const back = unsealFrame(sealKey(OTHER)!, sealFrame(key, 3, clear));
    expect(back).not.toBeNull();
    expect(Array.from(back!)).not.toEqual(Array.from(clear));
  });

  it('unsealFrame is null for a frame shorter than 6 bytes and for a clear snapshot frame', () => {
    expect(unsealFrame(key, new Uint8Array(0))).toBeNull();
    expect(unsealFrame(key, Uint8Array.of(Frame.Sealed, 1, 2, 3, 4))).toBeNull();
    expect(unsealFrame(key, sealFrame(key, 1, new Uint8Array(0)))).toBeNull();   // 5 bytes: no frame inside
    expect(unsealFrame(key, clearFrame(57))).toBeNull();
    expect(unsealFrame(key, encodeSnapshot({ tick: 9, own: null, bodies: [] }))).toBeNull();
  });
});

describe('a sealed snapshot is no snapshot frame until it is unsealed', () => {
  it('decodeSnapshot refuses the sealed frame, and reads the unsealed one as the direct decode', () => {
    const key = sealKey(NONCE)!;
    const clear = encodeSnapshot({ tick: 9, own: null, bodies: [], env: { revision: 3, epoch: 2, states: [{ id: 5, active: true }] } });
    const sealed = sealFrame(key, 12345, clear);
    expect(() => decodeSnapshot(sealed)).toThrow();
    expect(decodeSnapshot(unsealFrame(key, sealed)!)).toEqual(decodeSnapshot(clear));
  });
});

// The joint review of b8512eca4c: an iv is used once a connection -- the counter's wrap back to its start is the end.
describe('the seal\'s iv counter: every u32 once from its start, then no more', () => {
  it('advances by one, wraps past 0xffffffff to 0, and is null when the next would be the start again', async () => {
    const { nextSealIv } = await import('../src/net/seal');
    expect(nextSealIv(5, 7)).toBe(6);
    expect(nextSealIv(6, 7)).toBeNull();
    expect(nextSealIv(0xffffffff, 5)).toBe(0);
    expect(nextSealIv(0xffffffff, 0)).toBeNull();
    expect(nextSealIv(0, 0)).toBe(1);
  });
});
