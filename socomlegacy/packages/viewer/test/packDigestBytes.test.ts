import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256 } from '../src/texturePack';

/**
 * #1109 (a product-track adaptation, the same digests): `sha256` (src/texturePack.ts) hands Web Crypto the caller's own
 * buffer when the view covers it whole, where it copied every input before. These tests hold it to node's own SHA-256 of
 * the same bytes, however they are held, at every length around the hash's block and padding edges.
 *
 * Node's hash is the reference, not the old line. That one hashed `bytes.slice().buffer`, and a Node `Buffer`'s `slice` is a
 * view, not a copy: for a pooled `Buffer` it hashed the whole pool. For the other four ways of holding the bytes the old
 * line hashed exactly them, so there node's digest is the old digest.
 */

const LENGTHS = [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 4095, 4096, 4097, 65_536, 1_000_003];
const SEED = 1109;

/** `n` seeded bytes in a buffer of their own (xorshift32, its top byte). */
function bytesOf(n: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = SEED + n;
  for (let i = 0; i < n; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; out[i] = x >>> 24; }
  return out;
}
const node = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Every length, its bytes copied into what `hold` makes: the digest is node's for those bytes, and the input still holds
 * them after the call. Returns what was hashed, for a test to show it was held the way it says.
 */
async function digestsHeld(hold: (bytes: Uint8Array) => Uint8Array): Promise<Uint8Array[]> {
  const all: Uint8Array[] = [];
  for (const n of LENGTHS) {
    const bytes = bytesOf(n), held = hold(bytes);
    expect(same(held, bytes), `${n} bytes, before the call`).toBe(true);
    expect(await sha256(held), `${n} bytes`).toBe(node(bytes));
    expect(same(held, bytes), `${n} bytes, after the call`).toBe(true);
    all.push(held);
  }
  return all;
}

describe("#1109: a pack's digest is node's SHA-256 of exactly the bytes given, however they are held", () => {
  it('a view that covers its whole buffer', async () => {
    const held = await digestsHeld((bytes) => new Uint8Array(bytes));
    for (const h of held) expect([h.byteOffset, h.buffer.byteLength]).toEqual([0, h.byteLength]);
  });

  it('a view in the middle of a larger buffer whose other bytes are different', async () => {
    const BEFORE = 37, AFTER = 91;
    const held = await digestsHeld((bytes) => {
      const larger = new Uint8Array(BEFORE + bytes.length + AFTER).fill(0xa5);
      larger.set(bytes, BEFORE);
      return larger.subarray(BEFORE, BEFORE + bytes.length);
    });
    for (const h of held) expect([h.byteOffset, h.buffer.byteLength]).toEqual([BEFORE, BEFORE + h.byteLength + AFTER]);
  });

  // Catches a check of `byteOffset === 0` alone in place of the full cover: it would hash the bytes after the view too.
  it('a view that starts a larger buffer and stops short of its end', async () => {
    const AFTER = 91;
    const held = await digestsHeld((bytes) => {
      const larger = new Uint8Array(bytes.length + AFTER).fill(0xa5);
      larger.set(bytes);
      return larger.subarray(0, bytes.length);
    });
    for (const h of held) expect([h.byteOffset, h.buffer.byteLength]).toEqual([0, h.byteLength + AFTER]);
  });

  it("a Node Buffer, the small ones slices of node's shared pool", async () => {
    const held = await digestsHeld((bytes) => Buffer.from(bytes));
    const slices = held.filter((h) => h.byteLength > 0 && (h.byteOffset > 0 || h.buffer.byteLength > h.byteLength));
    expect(slices.length).toBeGreaterThan(0);
  });

  it('a view over a SharedArrayBuffer, covering it whole', async () => {
    const held = await digestsHeld((bytes) => {
      const shared = new Uint8Array(new SharedArrayBuffer(bytes.length));
      shared.set(bytes);
      return shared;
    });
    for (const h of held) {
      expect(h.buffer).toBeInstanceOf(SharedArrayBuffer);
      expect(h.buffer.byteLength).toBe(h.byteLength);
    }
  });

  it('the input changed after the call and before the await does not change the digest, whole buffer', async () => {
    for (const n of LENGTHS) {
      const bytes = bytesOf(n), held = new Uint8Array(bytes);
      const pending = sha256(held);                              // Web Crypto takes its copy here, at the call
      for (let i = 0; i < n; i++) held[i] = held[i]! ^ 0xff;
      expect(await pending, `${n} bytes`).toBe(node(bytes));
      expect(same(held, bytes), `${n} bytes, changed`).toBe(n === 0);
    }
  });
});
