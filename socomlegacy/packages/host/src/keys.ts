import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { forgeLayoutSignatureInput } from './forgeLayout';

/**
 * SA-5 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R5): a host's **node key** -- an Ed25519 pair
 * the host generates (`host keygen`). The operator hands the owner the public half; the owner validates the host on
 * central with it (`host add <host> --region us-east --operator <name> --key <public key>`), so central holds no host
 * secret: the validated list is a list of public keys, and a revoke marks one. The same key later signs the host's
 * results (SA-8). The private half lives on the host only (its env file, SA-12), never in git, a fixture or a log line.
 *
 * **Product track, an adaptation throughout** (OT.R27; the original had no community hosts). The texts:
 * - public: `s2u-node-pub.` + the key's 32 bytes, base64url (RFC 8037's `x`);
 * - private: `s2u-node-key.` + its 32-byte seed, base64url (RFC 8037's `d`).
 * The two prefixes differ so that a private key handed to central by mistake is refused by its prefix, not taken for a
 * public one (a seed and a public key are both 32 bytes). The host's id is the public key's RFC 7638 thumbprint, as
 * SA-4's `kid` (`packages/central/src/tickets.ts`), so the host derives it from its key alone.
 *
 * No message, `toString`, `toJSON` or inspection of a {@link NodeKey} repeats a private key's bytes.
 */

export const NODE_PUBLIC_PREFIX = 's2u-node-pub.';
export const NODE_PRIVATE_PREFIX = 's2u-node-key.';

/**
 * What the hello's signature covers (the control link, SA-5): a context naming the use, the link's protocol version,
 * central's nonce, the host's id and its release -- newline-separated ASCII. The context keeps a hello's signature from
 * standing for anything else the same key signs (SA-8's results).
 */
export const HELLO_SIGNATURE_CONTEXT = 's2u-host-hello';
/** The control link's protocol version the signature names (as `link.ts`'s `CONTROL_PROTOCOL_VERSION`; 7 since SA-7h, 6 since SA-9, 5 since P3's review F2). */
const SIGNED_PROTOCOL_VERSION = 7;

/**
 * SA-8a (SA.R23 (4)): what a result's signature covers -- the context, the signed form's own version (not the link's: a
 * journaled signature is re-verified at central's replay), the host's id and the raw report string, newline-separated.
 * As central's `hostResults.ts` (pinned equal by `test/outbox.test.ts`).
 */
export const RESULT_SIGNATURE_CONTEXT = 's2u-host-result';
export const RESULT_SIGNATURE_VERSION = 1;

/** The bytes a result's signature covers: `"s2u-host-result\n1\n" + hostId + "\n" + raw`, UTF-8. */
export function resultSignatureInput(hostId: string, raw: string): Buffer {
  return Buffer.from(`${RESULT_SIGNATURE_CONTEXT}\n${RESULT_SIGNATURE_VERSION}\n${hostId}\n${raw}`, 'utf8');
}

/** A fresh pair, as texts: the public one for the owner, the private one for the host's env file only. */
export interface NodeKeyPair { publicKey: string; privateKey: string }

const B64URL_32 = /^[A-Za-z0-9_-]{43}$/;

const notANodeKey = (): Error => new Error(`keys: not a node key (expected ${NODE_PRIVATE_PREFIX} and 43 base64url characters)`);

/** RFC 7638's thumbprint of an Ed25519 public key (`x`): the required members in lexical order, SHA-256, base64url. */
function thumbprint(x: string): string {
  return createHash('sha256').update(JSON.stringify({ crv: 'Ed25519', kty: 'OKP', x })).digest('base64url');
}

/** The host's id for a public key text (its thumbprint); throws on a text that is not one. */
export function hostIdOf(publicKey: string): string {
  if (!publicKey.startsWith(NODE_PUBLIC_PREFIX) || !B64URL_32.test(publicKey.slice(NODE_PUBLIC_PREFIX.length))) {
    throw new Error('keys: not a node public key');
  }
  return thumbprint(publicKey.slice(NODE_PUBLIC_PREFIX.length));
}

/** Makes a node key pair. */
export function keygen(): NodeKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const { x } = publicKey.export({ format: 'jwk' }) as { x: string };
  const { d } = privateKey.export({ format: 'jwk' }) as { d: string };
  return { publicKey: `${NODE_PUBLIC_PREFIX}${x}`, privateKey: `${NODE_PRIVATE_PREFIX}${d}` };
}

/** The bytes the hello's signature covers (see `HELLO_SIGNATURE_CONTEXT`). */
export function helloSignatureInput(nonce: string, hostId: string, version: string): Buffer {
  return Buffer.from(`${HELLO_SIGNATURE_CONTEXT}\n${SIGNED_PROTOCOL_VERSION}\n${nonce}\n${hostId}\n${version}`, 'utf8');
}

/** A host's node key, imported from its private text: it signs, and shows only its public half and id. */
export class NodeKey {
  readonly #key: KeyObject;
  readonly publicKey: string;
  readonly hostId: string;

  private constructor(key: KeyObject, x: string) {
    this.#key = key;
    this.publicKey = `${NODE_PUBLIC_PREFIX}${x}`;
    this.hostId = thumbprint(x);
  }

  /** Imports the private text (`s2u-node-key.<d>`). Throws, naming none of its bytes, on anything else. */
  static import(text: string): NodeKey {
    if (typeof text !== 'string' || !text.startsWith(NODE_PRIVATE_PREFIX)) throw notANodeKey();
    const d = text.slice(NODE_PRIVATE_PREFIX.length).trim();
    if (!B64URL_32.test(d)) throw notANodeKey();
    let key: KeyObject;
    let x: string;
    try {
      // The PKCS#8 wrapping of an Ed25519 seed (RFC 8410): a fixed 16-byte prefix and the 32 bytes.
      const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(d, 'base64url')]);
      key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
      x = (createPublicKey(key).export({ format: 'jwk' }) as { x: string }).x;
    } catch {
      throw notANodeKey();                                                    // node's own message is not repeated
    }
    return new NodeKey(key, x);
  }

  /** An Ed25519 signature over `input`, base64url. */
  sign(input: Uint8Array): string {
    return sign(null, input, this.#key).toString('base64url');
  }

  /** The hello's signature over central's nonce, this host's id and its release. */
  signHello(nonce: string, version: string): string {
    return this.sign(helloSignatureInput(nonce, this.hostId, version));
  }

  /** SA-8a: a result's signature over the raw report string this host made (`resultSignatureInput`). */
  signResult(raw: string): string {
    return this.sign(resultSignatureInput(this.hostId, raw));
  }

  /** SA-7i P4: a forge layout request's signature, for `game` at `time` (`forgeLayout.ts` `forgeLayoutSignatureInput`). */
  signForgeLayout(game: number, time: number): string {
    return this.sign(forgeLayoutSignatureInput(game, time, this.hostId));
  }

  toJSON(): { publicKey: string; hostId: string } {
    return { publicKey: this.publicKey, hostId: this.hostId };
  }

  toString(): string {
    return `NodeKey(${this.hostId})`;
  }
}
