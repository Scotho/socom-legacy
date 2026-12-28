import { createPrivateKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as central from '../../central/src/tickets';
import { WIDTHS } from '../../central/src/serviceStore';
import {
  GAME_TOKEN_ALG, GAME_TOKEN_TYP, GAME_TOKEN_VERSION, NOT_LOGGED_IN, NO_SEAT_IN_THAT_GAME, TOKEN_FLAG_CLAN, TOKEN_FLAG_WATCH,
  TOKEN_MAX_LENGTH, TOKEN_SKEW_MS, parsePublicKeys, verifyToken, type GameTokenClaims, type VerifyKeys,
} from '../src/ticket';
import * as ticket from '../src/ticket';

/**
 * SA-4 (the server split, SA.R5, SA.R12 as amended): the match server's half -- a game token verified offline against
 * the key set read from central's `/.well-known/s2u-keys` document, and the refusals the page already handles on a game
 * hello (`not logged in`, closed 4003; `no seat in that game`). Product track (OT.R27). Keys are generated at run time.
 *
 * Central's own signer (`../../central/src/tickets`) is used for the real round trip and the rotation; a local forger
 * makes the tokens central would never sign (a wrong `alg`, a side, a bad shape).
 */

const ISS = 'central.test';
const GAME = 41;
const T0 = 1_760_000_000_000;
const LIFE = central.GAME_TOKEN_LIFETIME_PLACEHOLDER;
const HOST = 'H'.repeat(43);   // SA-29: the host the game is placed on
const expect41 = { game: GAME, iss: ISS, host: HOST };

const b64 = (v: unknown): string => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v), 'utf8').toString('base64url');

interface Forger { kid: string; key: KeyObject; jwk: { kty: string; crv: string; x: string } }
function forger(kid = 'forge-key-1'): Forger {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const { x } = publicKey.export({ format: 'jwk' }) as { x: string };
  return { kid, key: privateKey, jwk: { kty: 'OKP', crv: 'Ed25519', x } };
}
const docOf = (...fs: (Forger & { retires?: number })[]): Record<string, unknown> =>
  ({ keys: fs.map((f) => ({ ...f.jwk, kid: f.kid, alg: 'EdDSA', use: 'sig', ...(f.retires === undefined ? {} : { retires: f.retires }) })), maxAge: 300 });

const claims = (over: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ v: 1, iss: ISS, game: GAME, host: HOST, acct: 7, name: 'Kingpin_Of_Ops', join: 0, flags: 0, iat: T0, exp: T0 + LIFE, ...over });
function forge(f: Forger, body: unknown = claims(), header: unknown = { alg: 'EdDSA', kid: f.kid, typ: 's2u-game' }): string {
  const h = b64(header);
  const c = b64(body);
  return `${h}.${c}.${sign(null, Buffer.from(`${h}.${c}`, 'ascii'), f.key).toString('base64url')}`;
}

const refused = (why: string) => ({ refused: why });

describe('SA-4: the key document read by the match server', () => {
  it('round-trips central\'s document: every accepted kid, its retire time, and the cache lifetime', () => {
    const keys = central.TicketKeys.open(central.memoryKeyStore(), T0, ISS);
    const old = keys.activeKid;
    const fresh = keys.rotate(T0 + 1);
    const doc = keys.publicKeys(T0 + 1);
    for (const body of [doc, JSON.stringify(doc)]) {
      const set = parsePublicKeys(body);
      expect([...set.keys.keys()].sort()).toEqual([old, fresh].sort());
      expect(set.keys.get(old)!.retires).toBe(T0 + 1 + central.TOKEN_KEY_OVERLAP_MS);
      expect(set.keys.get(fresh)!.retires).toBeNull();
      expect(set.maxAge).toBe(central.KEYS_DOCUMENT_MAX_AGE_S);
    }
  });

  it('skips a key of a type it does not know, and refuses a malformed document', () => {
    const f = forger();
    const ok = docOf(f);
    const other = { ...ok, keys: [...(ok.keys as object[]), { kty: 'EC', crv: 'P-256', kid: 'ec', x: 'a', y: 'b' }] };
    expect([...parsePublicKeys(other).keys.keys()]).toEqual([f.kid]);
    const bad: unknown[] = [
      'not json', null, [], {}, { keys: 'x', maxAge: 300 }, { keys: [], maxAge: -1 }, { keys: [], maxAge: '300' },
      { keys: [{ ...f.jwk, alg: 'EdDSA', use: 'sig' }], maxAge: 300 },                          // no kid
      { keys: [{ ...f.jwk, kid: 'k', crv: 'Ed448', alg: 'EdDSA', use: 'sig' }], maxAge: 300 },
      { keys: [{ ...f.jwk, kid: 'k', x: 'AAAA', alg: 'EdDSA', use: 'sig' }], maxAge: 300 },     // not 32 bytes
      { keys: [{ ...f.jwk, kid: 'k', alg: 'EdDSA', use: 'sig', retires: 'soon' }], maxAge: 300 },
      { keys: [{ ...f.jwk, kid: 'k', alg: 'EdDSA', use: 'sig' }, { ...f.jwk, kid: 'k', alg: 'EdDSA', use: 'sig' }], maxAge: 300 },
    ];
    for (const body of bad) expect(() => parsePublicKeys(body), JSON.stringify(body)).toThrow();
  });

  it('refuses a document carrying a private key, without repeating it', () => {
    const { privateKey } = generateKeyPairSync('ed25519');
    const jwk = privateKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string; d: string };
    let message = '';
    try { parsePublicKeys({ keys: [{ ...jwk, kid: 'leaky', alg: 'EdDSA', use: 'sig' }], maxAge: 300 }); } catch (e) { message = (e as Error).message; }
    expect(message).toMatch(/private member/);
    expect(message).not.toContain(jwk.d);
  });
});

describe('SA-4: a game token verified offline', () => {
  it('round-trips central\'s token to its claims', () => {
    const keys = central.TicketKeys.open(central.memoryKeyStore(), T0, ISS);
    const facts = { clan: { id: 3, tag: 'NSWC' }, told: { rating: 1500, medal: 2 }, loadouts: [{ slot: 1 }], ignore: [9, 12], chatFilter: true };
    const token = keys.sign({ game: GAME, host: HOST, acct: 7, name: 'Kingpin_Of_Ops', join: 1, flags: TOKEN_FLAG_WATCH | TOKEN_FLAG_CLAN, facts }, T0);
    const set = parsePublicKeys(JSON.stringify(keys.publicKeys(T0)));
    const got = verifyToken(token, set, T0 + 10, expect41);
    expect(got).toEqual({ v: 1, iss: ISS, game: GAME, host: HOST, acct: 7, name: 'Kingpin_Of_Ops', join: 1, flags: 3, iat: T0, exp: T0 + LIFE, facts } satisfies GameTokenClaims);
  });

  it('refuses a flipped signature byte, an unknown kid, and a wrong issuer as not logged in', () => {
    const f = forger();
    const set = parsePublicKeys(docOf(f));
    const token = forge(f);
    expect(verifyToken(token, set, T0, expect41)).toMatchObject({ game: GAME });
    const [h, c, s] = token.split('.');
    const sig = Buffer.from(s!, 'base64url');
    sig[10] = sig[10]! ^ 0x01;
    expect(verifyToken(`${h}.${c}.${sig.toString('base64url')}`, set, T0, expect41)).toEqual(refused(NOT_LOGGED_IN));
    const flippedClaims = b64(claims({ acct: 8 }));
    expect(verifyToken(`${h}.${flippedClaims}.${s}`, set, T0, expect41)).toEqual(refused(NOT_LOGGED_IN));
    expect(verifyToken(forge(forger('someone-else')), set, T0, expect41)).toEqual(refused(NOT_LOGGED_IN));
    expect(verifyToken(token, set, T0, { game: GAME, iss: 'elsewhere', host: HOST })).toEqual(refused(NOT_LOGGED_IN));
  });

  it('refuses an expired token and one not yet valid beyond the skew, as not logged in', () => {
    const f = forger();
    const set = parsePublicKeys(docOf(f));
    const token = forge(f);
    expect(verifyToken(token, set, T0 + LIFE + TOKEN_SKEW_MS - 1, expect41)).toMatchObject({ acct: 7 });
    expect(verifyToken(token, set, T0 + LIFE + TOKEN_SKEW_MS, expect41)).toEqual(refused(NOT_LOGGED_IN));
    expect(verifyToken(token, set, T0 - TOKEN_SKEW_MS, expect41)).toMatchObject({ acct: 7 });
    expect(verifyToken(token, set, T0 - TOKEN_SKEW_MS - 1, expect41)).toEqual(refused(NOT_LOGGED_IN));
  });

  it('refuses a token for another game as no seat in that game -- but a bad one for another game as not logged in', () => {
    const f = forger();
    const set = parsePublicKeys(docOf(f));
    expect(verifyToken(forge(f, claims({ game: 42 })), set, T0, expect41)).toEqual(refused(NO_SEAT_IN_THAT_GAME));
    expect(verifyToken(forge(f, claims({ game: 42 })), set, T0 + LIFE + TOKEN_SKEW_MS, expect41)).toEqual(refused(NOT_LOGGED_IN));
    expect(verifyToken(forge(forger('unknown'), claims({ game: 42 })), set, T0, expect41)).toEqual(refused(NOT_LOGGED_IN));
  });

  it('refuses a malformed token as not logged in, and never throws', () => {
    const f = forger();
    const set = parsePublicKeys(docOf(f));
    const good = forge(f);
    const [h, c, s] = good.split('.');
    const header = { alg: 'EdDSA', kid: f.kid, typ: 's2u-game' };
    const bad: unknown[] = [
      undefined, null, 42, {}, '', `${h}.${c}`, `${good}.x`, `${h}.${c}.`, `${h}.${c}.${s}=`, `${h}.*${c!.slice(1)}.${s}`,
      `${h}.${c}.${s!.slice(0, -2)}`,                                              // a 63-byte signature
      forge(f, 'not json'), forge(f, '[1,2]'), forge(f, 'null'),
      forge(f, claims(), 'not json'),
      forge(f, claims(), { ...header, alg: 'none' }), forge(f, claims(), { ...header, alg: 'HS256' }),
      forge(f, claims(), { ...header, typ: 'JWT' }), forge(f, claims(), { alg: 'EdDSA', kid: f.kid }),
      forge(f, claims(), { ...header, crit: ['x'] }), forge(f, claims(), { ...header, kid: 7 }),
      forge(f, claims({ v: 2 })), forge(f, claims({ join: 2 })), forge(f, claims({ join: 1, flags: 0 })),
      forge(f, claims({ flags: 4 })), forge(f, claims({ game: '41' })), forge(f, claims({ acct: -1 })),
      forge(f, claims({ name: '' })), forge(f, claims({ iat: T0 + 1, exp: T0 })), forge(f, claims({ exp: undefined })),
      forge(f, claims({ facts: [] })), forge(f, claims({ facts: { told: { rating: 'x', medal: 0 } } })),
      forge(f, claims({ facts: { ignore: ['nine'] } })), forge(f, claims({ extra: 1 })),
      forge(f, claims({ pad: 'x'.repeat(TOKEN_MAX_LENGTH) })),
    ];
    for (const token of bad) {
      let got: unknown;
      expect(() => { got = verifyToken(token, set, T0, expect41); }, String(token).slice(0, 60)).not.toThrow();
      expect(got, String(token).slice(0, 60)).toEqual(refused(NOT_LOGGED_IN));
    }
  });

  it('refuses a token carrying a side (SA.R12 as amended: the match server assigns it at the hello)', () => {
    const f = forger();
    const set = parsePublicKeys(docOf(f));
    expect(verifyToken(forge(f, claims({ side: 1 })), set, T0, expect41)).toEqual(refused(NOT_LOGGED_IN));
    expect(verifyToken(forge(f, claims({ facts: { side: 1 } })), set, T0, expect41)).toEqual(refused(NOT_LOGGED_IN));
    const ok = verifyToken(forge(f), set, T0, expect41);
    expect(ok).not.toHaveProperty('side');
  });

  it('verifies a token signed before a rotation through the overlap, and refuses it once its key retires', () => {
    const store = central.memoryKeyStore();
    const keys = central.TicketKeys.open(store, T0, ISS);
    const old = keys.activeKid;
    const before = keys.sign({ game: GAME, host: HOST, acct: 7, name: 'Kingpin_Of_Ops', join: 0, flags: 0 }, T0);
    const T1 = T0 + 1_000;
    keys.rotate(T1);
    const during = parsePublicKeys(keys.publicKeys(T1));
    expect(verifyToken(before, during, T1, expect41)).toMatchObject({ acct: 7 });
    const after = keys.sign({ game: GAME, host: HOST, acct: 8, name: 'Second', join: 0, flags: 0 }, T1);
    expect(verifyToken(after, during, T1, expect41)).toMatchObject({ acct: 8 });

    // The retire time is honoured offline, from a document fetched before it: a token by the old key, valid by its own
    // times, is refused from the retire instant on (made from the stored key -- the test's store, never the document).
    const R = T1 + central.TOKEN_KEY_OVERLAP_MS;
    const stored = store.peek()!.find((k) => k.kid === old)!;
    const oldKey: Forger = { kid: old, key: createPrivateKey({ key: { ...stored.jwk }, format: 'jwk' }), jwk: { kty: 'OKP', crv: 'Ed25519', x: stored.jwk.x } };
    const late = forge(oldKey, claims({ iat: R - 10, exp: R - 10 + LIFE }));
    expect(verifyToken(late, during, R - 1, expect41)).toMatchObject({ acct: 7 });
    expect(verifyToken(late, during, R, expect41)).toEqual(refused(NOT_LOGGED_IN));
    // And a document fetched after the retire no longer names the old key.
    const later: VerifyKeys = parsePublicKeys(keys.publicKeys(R));
    expect(later.keys.has(old)).toBe(false);
    expect(verifyToken(late, later, R - 1, expect41)).toEqual(refused(NOT_LOGGED_IN));
  });
});

describe('SA-4: the two halves agree', () => {
  it('on the layout, the flags and the bounds; the overlap outlasts a token and both skews', () => {
    expect([GAME_TOKEN_ALG, GAME_TOKEN_TYP, GAME_TOKEN_VERSION]).toEqual([central.GAME_TOKEN_ALG, central.GAME_TOKEN_TYP, central.GAME_TOKEN_VERSION]);
    expect([TOKEN_FLAG_WATCH, TOKEN_FLAG_CLAN]).toEqual([central.TOKEN_FLAG_WATCH, central.TOKEN_FLAG_CLAN]);
    expect([TOKEN_FLAG_WATCH, TOKEN_FLAG_CLAN]).toEqual([1, 2]);                // 343 §3.1 (4.), §4: the connect's masks 1 and 2
    expect(TOKEN_MAX_LENGTH).toBe(central.TOKEN_MAX_LENGTH);
    expect(central.TOKEN_KEY_OVERLAP_MS).toBeGreaterThan(LIFE + 2 * TOKEN_SKEW_MS);
    expect([NOT_LOGGED_IN, NO_SEAT_IN_THAT_GAME]).toEqual(['not logged in', 'no seat in that game']);
  });
});

describe('the release review\'s L2 (SA-42): the game token\'s name and life bounded, as the room and forge tokens bound their names', () => {
  const t = ticket as Record<string, unknown>;
  it('a name of at most GAME_TOKEN_NAME_MAX (32, the account name\'s field) reads; a longer one is not logged in', () => {
    expect(t['GAME_TOKEN_NAME_MAX'], 'ticket.ts GAME_TOKEN_NAME_MAX (L2)').toBe(32);
    const f = forger();
    const set = parsePublicKeys(docOf(f));
    expect(verifyToken(forge(f, claims({ name: 'N'.repeat(32) })), set, T0, expect41)).toMatchObject({ name: 'N'.repeat(32) });
    expect(verifyToken(forge(f, claims({ name: 'N'.repeat(33) })), set, T0, expect41)).toEqual(refused(NOT_LOGGED_IN));
    expect(verifyToken(forge(f, claims({ name: 'N'.repeat(4_000) })), set, T0, expect41)).toEqual(refused(NOT_LOGGED_IN));
  });

  it('exp - iat at most GAME_TOKEN_LIFE_MAX_MS (central\'s 60 s) + TOKEN_SKEW_MS; a longer life is not logged in, inside its times or not', () => {
    expect(t['GAME_TOKEN_LIFE_MAX_MS'], 'ticket.ts GAME_TOKEN_LIFE_MAX_MS (L2)').toBe(LIFE);
    const f = forger();
    const set = parsePublicKeys(docOf(f));
    expect(verifyToken(forge(f, claims({ exp: T0 + LIFE + TOKEN_SKEW_MS })), set, T0, expect41)).toMatchObject({ acct: 7 });
    expect(verifyToken(forge(f, claims({ exp: T0 + LIFE + TOKEN_SKEW_MS + 1 })), set, T0, expect41)).toEqual(refused(NOT_LOGGED_IN));
    expect(verifyToken(forge(f, claims({ exp: T0 + 10 * 365 * 86_400_000 })), set, T0 + 1_000, expect41)).toEqual(refused(NOT_LOGGED_IN));   // a ten-year token
  });

  it('the bounds are central\'s: its account name\'s field and its game token\'s life; the longest name central keeps signs and verifies', () => {
    expect(t['GAME_TOKEN_NAME_MAX']).toBe(WIDTHS.accountName);
    expect(t['GAME_TOKEN_LIFE_MAX_MS']).toBe(central.GAME_TOKEN_LIFETIME_PLACEHOLDER);
    const keys = central.TicketKeys.open(central.memoryKeyStore(), T0, ISS);
    const name = 'A'.repeat(WIDTHS.accountName - 1);                          // a name fits the field at 1..31 bytes
    const token = keys.sign({ game: GAME, host: HOST, acct: 7, name, join: 0, flags: 0 }, T0);
    expect(verifyToken(token, parsePublicKeys(keys.publicKeys(T0)), T0, expect41)).toMatchObject({ name });
  });
});
