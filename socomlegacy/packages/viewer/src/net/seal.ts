import { Frame } from './protocol';

/**
 * THE SNAPSHOT SEAL -- a BROWSER ADAPTATION of the port's own WebSocket wire, with no original (the product track; the
 * owner's request of 2026-12-05: "harden our existing packets enough that existing wallhacks wouldn't be functional",
 * and his choice "Try a packet scramble tonight"). It changes nothing the game does.
 *
 * It is OBFUSCATION, NOT CRYPTOGRAPHY. Its one purpose: a tool written against the clear snapshot frame (`Frame.Snapshot`)
 * -- a reader of the socket's frames, inside the page or outside it -- reads nothing from a sealed one until its author
 * follows the page's own code. It hides nothing from a page that runs our code (the key is in the welcome, the mix is
 * below); only the fog of war removes information from the wire.
 *
 * The frame: `[u8 Frame.Sealed][u32 iv, little-endian][the whole clear frame, its type byte included, XOR a keystream]`.
 * The keystream's 32-bit word `w` (bytes `4w .. 4w+3`, little-endian) is a mix of two of the key's four words, the iv and
 * `w` (two murmur3-finalizer rounds); stateless and deterministic, so a frame unseals on its own whatever arrived before.
 * Pure: no imports but `Frame`, no `Buffer`, no crypto -- the page and the match server (Node) run the same code.
 */

/** The welcome's nonce: 32 hex characters, four u32 words (a browser adaptation; `ServerEvent` welcome's `seal`). */
export const SEAL_NONCE_HEX_LENGTH = 32;

const NONCE_PATTERN = /^[0-9a-fA-F]{32}$/;

/** The bytes a sealed frame adds to the clear one: its type byte and the u32 iv. */
const SEAL_HEAD_BYTES = 5;

/** The key of a nonce (the welcome's `seal`): four u32 words, or null unless exactly 32 hex characters. */
export function sealKey(nonceHex: string): Uint32Array | null {
  if (typeof nonceHex !== 'string' || !NONCE_PATTERN.test(nonceHex)) return null;
  const key = new Uint32Array(4);
  for (let w = 0; w < 4; w++) key[w] = parseInt(nonceHex.slice(w * 8, w * 8 + 8), 16) >>> 0;
  return key;
}

/** murmur3's 32-bit finalizer: an avalanche over one word (obfuscation's mixing, no secrecy claimed). */
function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** The keystream's word `w` under `key` and `iv`. */
function streamWord(key: Uint32Array, iv: number, w: number): number {
  const a = key[w & 3]!, b = key[(w + 1) & 3]!;
  const first = fmix32((a ^ iv ^ Math.imul(w + 1, 0x9e3779b9)) >>> 0);
  return fmix32((first ^ b ^ Math.imul(iv ^ w, 0x27d4eb2f)) >>> 0);
}

/** `dst[at + i] = src[from + i] ^ keystream[i]` for `count` bytes. */
function mix(key: Uint32Array, iv: number, src: Uint8Array, from: number, dst: Uint8Array, at: number, count: number): void {
  let word = 0;
  for (let i = 0; i < count; i++) {
    if ((i & 3) === 0) word = streamWord(key, iv, i >>> 2);
    dst[at + i] = src[from + i]! ^ ((word >>> (8 * (i & 3))) & 255);
  }
}

/** A clear frame sealed under `key` and `iv` (the server's per-connection counter): `Frame.Sealed`, the iv, the mix. */
export function sealFrame(key: Uint32Array, iv: number, frame: Uint8Array): Uint8Array {
  const v = iv >>> 0;
  const out = new Uint8Array(frame.byteLength + SEAL_HEAD_BYTES);
  out[0] = Frame.Sealed;
  out[1] = v & 255;
  out[2] = (v >>> 8) & 255;
  out[3] = (v >>> 16) & 255;
  out[4] = (v >>> 24) & 255;
  mix(key, v, frame, 0, out, SEAL_HEAD_BYTES, frame.byteLength);
  return out;
}

/** The clear frame inside a sealed one; null when shorter than 6 bytes or not `Frame.Sealed`. */
export function unsealFrame(key: Uint32Array, sealed: Uint8Array): Uint8Array | null {
  if (sealed.byteLength < SEAL_HEAD_BYTES + 1 || sealed[0] !== Frame.Sealed) return null;
  const iv = (sealed[1]! | (sealed[2]! << 8) | (sealed[3]! << 16) | (sealed[4]! << 24)) >>> 0;
  const out = new Uint8Array(sealed.byteLength - SEAL_HEAD_BYTES);
  mix(key, iv, sealed, SEAL_HEAD_BYTES, out, 0, out.byteLength);
  return out;
}

/**
 * The iv after `iv` on a connection whose counter started at `start`, or null when that would be `start` again: every
 * u32 is used once a connection (2^32 sealed snapshots, years at the snapshot rate), and the server ends the connection
 * at the wrap rather than repeat one (the joint review of 2026-12-05). No integrity is claimed anywhere: a frame's
 * integrity is the transport's (the WebSocket's TCP and TLS).
 */
export function nextSealIv(iv: number, start: number): number | null {
  const next = ((iv >>> 0) + 1) >>> 0;
  return next === (start >>> 0) ? null : next;
}
