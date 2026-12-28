import { createPublicKey, verify, type KeyObject } from 'node:crypto';

/**
 * SA-4 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R5, SA.R12 as amended 2026-10-17): the match
 * server's half of the **game token** -- checked offline, against the key set read from central's
 * `/.well-known/s2u-keys` document, never by a call to central per token. The token stands in for the original
 * connect's session and access keys (research 343 §4); its claims are the seat the match server takes a hello from.
 *
 * **Product track, an adaptation throughout** (OT.R27): the envelope, the keys and the document are ours. The refusals
 * are the two the page already handles on a game hello (`packages/match/src/server.ts`'s `joinGame`, closed 4003;
 * `bridge.ts`'s `join`): `not logged in` for any token that is not good (a bad signature, an unknown or retired key, a
 * malformed or expired one, one not yet valid beyond the skew, another issuer's), and `no seat in that game` for a good
 * token for another game. This module answers the refusal; the caller closes the socket.
 *
 * The layout, as central's `packages/central/src/tickets.ts` signs it (stand-alone: the packages share no code):
 *   `base64url(header) "." base64url(claims) "." base64url(signature)`, unpadded; Ed25519 over the ASCII of the first
 *   two parts and their dot; header exactly `{ alg: 'EdDSA', kid, typ: 's2u-game' }`; claims exactly
 *   `{ v: 1, iss, game, acct, name, join, flags, iat, exp, facts? }`, times in ms since the epoch. A member the layout
 *   does not name is refused -- a side above all (SA.R12 as amended: the match server assigns it at the hello).
 */

/**
 * An adaptation (two machines' clocks, no original): how far the match server's clock may lag or lead central's. A
 * token is good from `iat - TOKEN_SKEW_MS` to `exp + TOKEN_SKEW_MS`, and a key until its `retires`. Five seconds: hosts
 * keep network time to well under a second; a host further off than this refuses every hello, which is the operator's to
 * see.
 */
export const TOKEN_SKEW_MS = 5_000;

/** An adaptation: the longest token accepted, in characters; refused before any decoding. As central's. */
export const TOKEN_MAX_LENGTH = 16_384;

/**
 * The release review's L2 (SA-42): the longest name a game token carries -- an account's name, which central keeps in
 * the account name's field (`WIDTHS.accountName`, 32 bytes, a name of 1..31; `serviceStore.ts`), pinned equal by
 * `ticket.test.ts`. The room and forge tokens cap theirs the same way (`ROOM_NAME_MAX`, `FORGE_NAME_MAX`).
 */
export const GAME_TOKEN_NAME_MAX = 32;

/**
 * The release review's L2 (SA-42): the longest life a game token may claim -- central's game token life (`tickets.ts`
 * `GAME_TOKEN_LIFETIME_PLACEHOLDER`, 60 s, ledgered there), pinned equal by `ticket.test.ts`; `exp - iat` past it and
 * `TOKEN_SKEW_MS` is refused, so a token minted with a long life (a bug at central, or a key misused) is never good for
 * longer than central's own. The room and forge tokens are read by their own readers (`readRoomClaims`,
 * `readForgeClaims`). SA-42's batch review (finding 6): a rise of central's
 * `GAME_TOKEN_LIFETIME_PLACEHOLDER` must ship to the hosts first (this bound raised with it, the hosts updated), then to
 * central -- the other way round, every token central signs is refused on a host still at the older bound.
 */
export const GAME_TOKEN_LIFE_MAX_MS = 60_000;

export const GAME_TOKEN_ALG = 'EdDSA';
export const GAME_TOKEN_TYP = 's2u-game';
export const GAME_TOKEN_VERSION = 1;
/** The connect's flags (343 §3.1 item 4, §4): mask 1 a watch -- set exactly when the join type is 1 -- and mask 2 a clan member. */
export const TOKEN_FLAG_WATCH = 1;
export const TOKEN_FLAG_CLAN = 2;

/** The page's own refusal words for a game hello (`protocol.ts`; `bridge.ts`'s `join`), closed 4003 by the caller. */
export const NOT_LOGGED_IN = 'not logged in';
export const NO_SEAT_IN_THAT_GAME = 'no seat in that game';

/** The seat's frozen facts (SA.R12), as central's `SeatFacts`; filled by SA-6. */
export interface SeatFacts {
  clan?: { id: number; tag: string };
  told?: { rating: number; medal: number };
  loadouts?: unknown[];
  ignore?: number[];
  chatFilter?: boolean;
  /** SA-7a (the seat's ruling 6): the facts' stamp, central's; the match server keeps the newest of each fact. */
  factsSeq?: number;
}

/** A good token's claims: the seat, whole, with no side. */
export interface GameTokenClaims {
  v: 1; iss: string; game: number;
  /** SA-29 (the mid-lane review's 3.5): the hostId of the host the game is placed on; a token naming another is refused. */
  host: string;
  acct: number; name: string; join: 0 | 1; flags: number; iat: number; exp: number; facts?: SeatFacts;
}

export type TokenRefusal = { refused: typeof NOT_LOGGED_IN | typeof NO_SEAT_IN_THAT_GAME };

/** One accepted key: its public half and the instant it stops being accepted (null while it is central's active key). */
export interface VerifyKey { kid: string; key: KeyObject; retires: number | null }
/** The key set a match server holds, read from central's document, and how long it may keep it (seconds). */
export interface VerifyKeys { keys: Map<string, VerifyKey>; maxAge: number }

const badDocument = (what: string): Error => new Error(`ticket: central's key document is malformed (${what})`);

/**
 * Reads the body of `/.well-known/s2u-keys` (its text or its parsed JSON) into a key set. A key of a type this server
 * does not know is skipped (a later algorithm); anything else malformed throws, so the caller keeps the set it has.
 * A document carrying a private member is refused outright. No message repeats a key's bytes.
 */
export function parsePublicKeys(body: unknown): VerifyKeys {
  let doc: unknown = body;
  if (typeof body === 'string') {
    try { doc = JSON.parse(body); } catch { throw badDocument('not JSON'); }
  }
  if (!isObject(doc) || !Array.isArray(doc.keys)) throw badDocument('no keys list');
  const maxAge = doc.maxAge;
  if (!Number.isSafeInteger(maxAge) || (maxAge as number) < 0) throw badDocument('no cache life');
  const keys = new Map<string, VerifyKey>();
  for (const k of doc.keys as unknown[]) {
    if (!isObject(k)) throw badDocument('a key that is not an object');
    if ('d' in k) throw badDocument('a key carries a private member');
    if (k.kty !== 'OKP') continue;
    const kid = k.kid;
    if (typeof kid !== 'string' || kid.length === 0) throw badDocument('a key without a kid');
    if (k.crv !== 'Ed25519' || (k.alg !== undefined && k.alg !== GAME_TOKEN_ALG) || (k.use !== undefined && k.use !== 'sig')) {
      throw badDocument(`key ${kid}: not an Ed25519 signing key`);
    }
    if (typeof k.x !== 'string' || !isB64url(k.x) || Buffer.from(k.x, 'base64url').length !== 32) throw badDocument(`key ${kid}: its public key`);
    const retires = k.retires === undefined ? null : k.retires;
    if (retires !== null && !Number.isSafeInteger(retires)) throw badDocument(`key ${kid}: its retire time`);
    if (keys.has(kid)) throw badDocument(`key ${kid} listed twice`);
    let key: KeyObject;
    try { key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: k.x }, format: 'jwk' }); } catch { throw badDocument(`key ${kid}: does not import`); }
    keys.set(kid, { kid, key, retires: retires as number | null });
  }
  return { keys, maxAge: maxAge as number };
}

/**
 * Checks a game hello's token at `now`, offline: the claims of a good token for `expect.game` from `expect.iss`, else
 * the refusal. Never throws. Order: the shape, the key, the signature, the claims, the issuer, the times; and only then
 * the game, so `no seat in that game` is told only of a token central truly signed and still good.
 */
export function verifyToken(token: unknown, keys: VerifyKeys, now: number, expect: { game: number; iss: string; host: string }): GameTokenClaims | TokenRefusal {
  const no: TokenRefusal = { refused: NOT_LOGGED_IN };
  try {
    if (typeof token !== 'string' || token.length === 0 || token.length > TOKEN_MAX_LENGTH) return no;
    const parts = token.split('.');
    if (parts.length !== 3) return no;
    const [h, c, s] = parts as [string, string, string];
    const header = decodeJson(h);
    if (!isObject(header) || !exactKeys(header, ['alg', 'kid', 'typ'], [])) return no;
    if (header.alg !== GAME_TOKEN_ALG || header.typ !== GAME_TOKEN_TYP || typeof header.kid !== 'string') return no;
    const key = keys.keys.get(header.kid);
    if (!key || (key.retires !== null && now >= key.retires)) return no;
    if (!isB64url(s)) return no;
    const sig = Buffer.from(s, 'base64url');
    if (sig.length !== 64 || !verify(null, Buffer.from(`${h}.${c}`, 'ascii'), key.key, sig)) return no;
    const claims = readClaims(decodeJson(c));
    if (!claims || claims.iss !== expect.iss) return no;
    if (now < claims.iat - TOKEN_SKEW_MS || now >= claims.exp + TOKEN_SKEW_MS) return no;
    // SA-29 (3.5): another game's, or another host's (a token minted for a game placed elsewhere), is no seat here
    if (claims.game !== expect.game || claims.host !== expect.host) return { refused: NO_SEAT_IN_THAT_GAME };
    return claims;
  } catch {
    return no;
  }
}

/**
 * SA-9 (the server split, SA.R21 (d), SA.R24): the **replay grant**'s type and claims' version, as central's `tickets.ts`
 * signs them (pinned equal by central's `replayGrant.test.ts`). The envelope is the game token's -- the same layout, the
 * same keys and document -- with header `{ alg: 'EdDSA', kid, typ: 's2u-replay' }` and claims exactly
 * `{ v: 1, iss, host, rid, acct, iat, exp }` -- or, MS-6's public grant (MS.R2), `public: true` in place of `acct`.
 * `verifyToken` refuses this type, `verifyReplayGrant` every other.
 */
export const REPLAY_GRANT_TYP = 's2u-replay';
export const REPLAY_GRANT_VERSION = 1;

/**
 * SA-7h (the server split, SA.R14): the **room token**'s type and claims' version, as central's `tickets.ts` signs them
 * (pinned equal by `roomToken.test.ts`): a seat in a host's standing room, the game token's envelope and keys, header
 * `{ alg: 'EdDSA', kid, typ: 's2u-room' }`, claims exactly `{ v: 1, iss, host, room, name, iat, exp }` and an account's
 * `acct` (a typed-name guest's has none); `host` the hostId whose room it seats (the review's F2). `verifyToken` refuses
 * this type, `verifyRoomToken` every other.
 */
export const ROOM_TOKEN_TYP = 's2u-room';
export const ROOM_TOKEN_VERSION = 1;
/** The refusal for a good room token naming another room (closed 4003 by the caller, as `NO_SEAT_IN_THAT_GAME`). */
export const NO_SEAT_IN_THAT_ROOM = 'no seat in that room';
/** A standing room's key, `MP<n>/classic` (central's `ROOM_KEY`). */
const ROOM_KEY = /^MP\d{1,2}\/classic$/;
/** The longest name a room token carries (central's `ROOM_TOKEN_NAME_MAX`). */
const ROOM_NAME_MAX = 32;

/**
 * SA-7i P2 (the server split, SA.R14; FG.R20, FG.R21, OT.R55): the **forge token**'s type and claims' version, as
 * central's `tickets.ts` signs them (pinned equal by `forgeToken.test.ts`): a seat in a forge lobby placed on a host,
 * header `{ alg: 'EdDSA', kid, typ: 's2u-forge' }`, claims exactly `{ v: 1, iss, host, game, acct, name, watch, lobbyHost,
 * hostTicket, canHost, iat, exp }` -- `acct` an account's id or an OT.R55 guest's negative one, never 0; `lobbyHost` the
 * lobby's host's account (the star and the hand-on, never a side), `hostTicket` proved by the host ticket (the SEALs and
 * the star, as central seats it), `canHost` whether it may take the lobby on (SA-7i P5). `verifyToken` and `verifyRoomToken`
 * refuse this type, `verifyForgeToken` every other.
 */
export const FORGE_TOKEN_TYP = 's2u-forge';
export const FORGE_TOKEN_VERSION = 1;
/** The longest name a forge token carries (central's `FORGE_TOKEN_NAME_MAX`). */
const FORGE_NAME_MAX = 64;

/** A good forge token's claims: the seat, whole. */
export interface ForgeTokenClaims {
  v: 1; iss: string; host: string; game: number; acct: number; name: string; watch: 0 | 1; lobbyHost: boolean; hostTicket: boolean; canHost: boolean;
  /** SA-7i's last re-check: the lobby's lock epoch at the signing (0: open). */
  lockEpoch: number;
  /** SA-7i's re-check (F4): whether central had admitted the account to the lobby at the signing. */
  admitted: boolean;
  iat: number; exp: number;
}

/**
 * Checks a forge lobby's hello token at `now`, offline, for game `expect.game` on the host `expect.host` from
 * `expect.iss`: the claims, else the refusal (`not logged in`; `no seat in that game` -- another game, or this game on
 * another host -- only for a token central truly signed and still good). Never throws.
 */
export function verifyForgeToken(token: unknown, keys: VerifyKeys, now: number, expect: { game: number; iss: string; host: string }): ForgeTokenClaims | TokenRefusal {
  const no: TokenRefusal = { refused: NOT_LOGGED_IN };
  try {
    if (typeof token !== 'string' || token.length === 0 || token.length > TOKEN_MAX_LENGTH) return no;
    const parts = token.split('.');
    if (parts.length !== 3) return no;
    const [h, c, s] = parts as [string, string, string];
    const header = decodeJson(h);
    if (!isObject(header) || !exactKeys(header, ['alg', 'kid', 'typ'], [])) return no;
    if (header.alg !== GAME_TOKEN_ALG || header.typ !== FORGE_TOKEN_TYP || typeof header.kid !== 'string') return no;
    const key = keys.keys.get(header.kid);
    if (!key || (key.retires !== null && now >= key.retires)) return no;
    if (!isB64url(s)) return no;
    const sig = Buffer.from(s, 'base64url');
    if (sig.length !== 64 || !verify(null, Buffer.from(`${h}.${c}`, 'ascii'), key.key, sig)) return no;
    const claims = readForgeClaims(decodeJson(c));
    if (!claims || claims.iss !== expect.iss) return no;
    if (now < claims.iat - TOKEN_SKEW_MS || now >= claims.exp + TOKEN_SKEW_MS) return no;
    if (claims.game !== expect.game || claims.host !== expect.host) return { refused: NO_SEAT_IN_THAT_GAME };
    return claims;
  } catch {
    return no;
  }
}

/** A forge token's claims, exactly the layout's members and well typed, copied out; null for anything else. */
function readForgeClaims(c: unknown): ForgeTokenClaims | null {
  if (!isObject(c) || !exactKeys(c, ['v', 'iss', 'host', 'game', 'acct', 'name', 'watch', 'lobbyHost', 'hostTicket', 'canHost', 'lockEpoch', 'admitted', 'iat', 'exp'], [])) return null;
  const { v, iss, host, game, acct, name, watch, lobbyHost, hostTicket, canHost, lockEpoch, admitted, iat, exp } = c;
  if (v !== FORGE_TOKEN_VERSION || typeof iss !== 'string' || typeof host !== 'string' || !GRANT_HOST.test(host) || !isId(game)) return null;
  if (!isInt(acct) || acct === 0) return null;
  if (typeof name !== 'string' || name.length === 0 || name.length > FORGE_NAME_MAX) return null;
  if ((watch !== 0 && watch !== 1) || typeof lobbyHost !== 'boolean' || typeof hostTicket !== 'boolean' || typeof canHost !== 'boolean') return null;
  if (!Number.isSafeInteger(lockEpoch) || (lockEpoch as number) < 0 || typeof admitted !== 'boolean') return null;
  if (!isInt(iat) || !isInt(exp) || exp <= iat) return null;
  return { v: FORGE_TOKEN_VERSION, iss, host, game, acct, name, watch, lobbyHost, hostTicket, canHost, lockEpoch: lockEpoch as number, admitted, iat, exp };
}

/** A good room token's claims: the room, the seat's name, and the account for a signed-in one. */
export interface RoomTokenClaims { v: 1; iss: string; host: string; room: string; name: string; acct?: number; iat: number; exp: number }

/**
 * Checks a standing room's hello token at `now`, offline, for `expect.room` on the host `expect.host` from `expect.iss`:
 * the claims, else the refusal (`not logged in`; `no seat in that room` -- another room, or this room's key on another
 * host -- only for a token central truly signed and still good). Never throws.
 */
export function verifyRoomToken(token: unknown, keys: VerifyKeys, now: number, expect: { room: string; iss: string; host: string }): RoomTokenClaims | { refused: typeof NOT_LOGGED_IN | typeof NO_SEAT_IN_THAT_ROOM } {
  const no = { refused: NOT_LOGGED_IN } as const;
  try {
    if (typeof token !== 'string' || token.length === 0 || token.length > TOKEN_MAX_LENGTH) return no;
    const parts = token.split('.');
    if (parts.length !== 3) return no;
    const [h, c, s] = parts as [string, string, string];
    const header = decodeJson(h);
    if (!isObject(header) || !exactKeys(header, ['alg', 'kid', 'typ'], [])) return no;
    if (header.alg !== GAME_TOKEN_ALG || header.typ !== ROOM_TOKEN_TYP || typeof header.kid !== 'string') return no;
    const key = keys.keys.get(header.kid);
    if (!key || (key.retires !== null && now >= key.retires)) return no;
    if (!isB64url(s)) return no;
    const sig = Buffer.from(s, 'base64url');
    if (sig.length !== 64 || !verify(null, Buffer.from(`${h}.${c}`, 'ascii'), key.key, sig)) return no;
    const claims = readRoomClaims(decodeJson(c));
    if (!claims || claims.iss !== expect.iss) return no;
    if (now < claims.iat - TOKEN_SKEW_MS || now >= claims.exp + TOKEN_SKEW_MS) return no;
    if (claims.room !== expect.room || claims.host !== expect.host) return { refused: NO_SEAT_IN_THAT_ROOM };
    return claims;
  } catch {
    return no;
  }
}

/** A room token's claims, exactly the layout's members and well typed, copied out; null for anything else. */
function readRoomClaims(c: unknown): RoomTokenClaims | null {
  if (!isObject(c) || !exactKeys(c, ['v', 'iss', 'host', 'room', 'name', 'iat', 'exp'], ['acct'])) return null;
  const { v, iss, host, room, name, acct, iat, exp } = c;
  if (v !== ROOM_TOKEN_VERSION || typeof iss !== 'string' || typeof room !== 'string' || !ROOM_KEY.test(room)) return null;
  if (typeof host !== 'string' || !GRANT_HOST.test(host)) return null;
  if (typeof name !== 'string' || name.length === 0 || name.length > ROOM_NAME_MAX) return null;
  if (acct !== undefined && !isId(acct)) return null;
  if (!isInt(iat) || !isInt(exp) || exp <= iat) return null;
  return { v: ROOM_TOKEN_VERSION, iss, host, room, name, ...(acct !== undefined ? { acct: acct as number } : {}), iat, exp };
}

/**
 * A good replay grant's claims: the host that keeps the replay (its hostId), the replay, the account, its life. MS-6
 * (MS.R2, the owner 2026-11-07: every replay public, down to the host's door): or `public: true` in place of `acct` --
 * the grant central's public fetch mints for any caller, naming no account; exactly one of the two.
 */
export type ReplayGrantClaims =
  | { v: 1; iss: string; host: string; rid: string; acct: number; iat: number; exp: number }
  | { v: 1; iss: string; host: string; rid: string; public: true; iat: number; exp: number };

/**
 * Why a grant was refused: `bad grant` for anything that is not a good grant for this host's replay now; `unknown key`
 * for a well-formed one naming a key the document does not hold (`kid`) -- the door may refetch central's document once
 * (a rotation it has not seen) and check again; never told to the page, which sees 404 either way.
 */
export type GrantRefusal = { refused: 'bad grant' } | { refused: 'unknown key'; kid: string };

/** A replay id's form (`./replay/sidecar` `REPLAY_ID_PATTERN`: 16 lower-case hex), kept here so this module imports nothing. */
const GRANT_RID = /^[0-9a-f]{16}$/;
/** A hostId's form (RFC 7638's thumbprint, base64url, as central's `directory.ts` and the host's `keys.ts` derive it). */
const GRANT_HOST = /^[A-Za-z0-9_-]{43}$/;

/**
 * Checks a replay grant at `now`, offline, for the replay `expect.rid` on the host `expect.host` from `expect.iss`: the
 * claims, else the refusal. Never throws. Order: the shape, the key, the signature, the claims, the issuer, the times,
 * then the host and the replay. The account (`acct`) is the caller's to hold against the replay's own accounts; a
 * public grant (MS-6, `public: true`) names none.
 */
export function verifyReplayGrant(grant: unknown, keys: VerifyKeys, now: number, expect: { iss: string; host: string; rid: string }): ReplayGrantClaims | GrantRefusal {
  const no: GrantRefusal = { refused: 'bad grant' };
  try {
    if (typeof grant !== 'string' || grant.length === 0 || grant.length > TOKEN_MAX_LENGTH) return no;
    const parts = grant.split('.');
    if (parts.length !== 3) return no;
    const [h, c, s] = parts as [string, string, string];
    const header = decodeJson(h);
    if (!isObject(header) || !exactKeys(header, ['alg', 'kid', 'typ'], [])) return no;
    if (header.alg !== GAME_TOKEN_ALG || header.typ !== REPLAY_GRANT_TYP || typeof header.kid !== 'string' || header.kid.length === 0) return no;
    const key = keys.keys.get(header.kid);
    if (!key) return { refused: 'unknown key', kid: header.kid.slice(0, 128) };
    if (key.retires !== null && now >= key.retires) return no;
    if (!isB64url(s)) return no;
    const sig = Buffer.from(s, 'base64url');
    if (sig.length !== 64 || !verify(null, Buffer.from(`${h}.${c}`, 'ascii'), key.key, sig)) return no;
    const claims = readGrantClaims(decodeJson(c));
    if (!claims || claims.iss !== expect.iss) return no;
    if (now < claims.iat - TOKEN_SKEW_MS || now >= claims.exp + TOKEN_SKEW_MS) return no;
    if (claims.host !== expect.host || claims.rid !== expect.rid) return no;
    return claims;
  } catch {
    return no;
  }
}

/**
 * A grant's claims, exactly the layout's members and well typed, copied out; null for anything else. MS-6: `acct` an
 * account's id, or `public` exactly `true` in its place -- never both, never neither.
 */
function readGrantClaims(c: unknown): ReplayGrantClaims | null {
  if (!isObject(c)) return null;
  const pub = 'public' in c;
  if (!exactKeys(c, ['v', 'iss', 'host', 'rid', pub ? 'public' : 'acct', 'iat', 'exp'], [])) return null;
  const { v, iss, host, rid, acct, iat, exp } = c;
  if (v !== REPLAY_GRANT_VERSION || typeof iss !== 'string' || typeof host !== 'string' || !GRANT_HOST.test(host)) return null;
  if (typeof rid !== 'string' || !GRANT_RID.test(rid) || (pub ? c.public !== true : !isId(acct))) return null;
  if (!isInt(iat) || !isInt(exp) || exp <= iat) return null;
  return pub ? { v: REPLAY_GRANT_VERSION, iss, host, rid, public: true, iat, exp } : { v: REPLAY_GRANT_VERSION, iss, host, rid, acct: acct as number, iat, exp };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Every member is one of `required` or `optional`, and every `required` one is present. */
function exactKeys(o: Record<string, unknown>, required: readonly string[], optional: readonly string[]): boolean {
  const names = Object.keys(o);
  return required.every((k) => k in o) && names.every((k) => required.includes(k) || optional.includes(k));
}

/** Unpadded base64url in its one canonical spelling (`Buffer` alone would skip a stray character). */
function isB64url(s: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(s) && s.length % 4 !== 1 && Buffer.from(s, 'base64url').toString('base64url') === s;
}

function decodeJson(part: string): unknown {
  if (!isB64url(part)) return undefined;
  try { return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown; } catch { return undefined; }
}

const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1;
const isInt = (n: unknown): n is number => Number.isSafeInteger(n);

/** The claims, exactly the layout's members and well typed, copied out; null for anything else. */
function readClaims(c: unknown): GameTokenClaims | null {
  if (!isObject(c) || !exactKeys(c, ['v', 'iss', 'game', 'host', 'acct', 'name', 'join', 'flags', 'iat', 'exp'], ['facts'])) return null;
  const { v, iss, game, host, acct, name, join, flags, iat, exp } = c;
  if (v !== GAME_TOKEN_VERSION || typeof iss !== 'string' || !isInt(game) || !isId(acct)) return null;
  if (typeof host !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(host)) return null;   // SA-29: a hostId, required
  if (typeof name !== 'string' || name.length === 0 || name.length > GAME_TOKEN_NAME_MAX) return null;   // L2: capped
  if (join !== 0 && join !== 1) return null;
  if (!isInt(flags) || (flags & ~(TOKEN_FLAG_WATCH | TOKEN_FLAG_CLAN)) !== 0 || (flags & TOKEN_FLAG_WATCH) !== join) return null;
  if (!isInt(iat) || !isInt(exp) || exp <= iat) return null;
  if (exp - iat > GAME_TOKEN_LIFE_MAX_MS + TOKEN_SKEW_MS) return null;   // L2: no longer than central's own life
  const out: GameTokenClaims = { v: GAME_TOKEN_VERSION, iss, game, host, acct, name, join, flags, iat, exp };
  if (c.facts !== undefined) {
    const facts = readFacts(c.facts);
    if (!facts) return null;
    out.facts = facts;
  }
  return out;
}

function readFacts(f: unknown): SeatFacts | null {
  if (!isObject(f) || !exactKeys(f, [], ['clan', 'told', 'loadouts', 'ignore', 'chatFilter', 'factsSeq'])) return null;
  const out: SeatFacts = {};
  if (f.clan !== undefined) {
    if (!isObject(f.clan) || !exactKeys(f.clan, ['id', 'tag'], []) || !isId(f.clan.id) || typeof f.clan.tag !== 'string') return null;
    out.clan = { id: f.clan.id, tag: f.clan.tag };
  }
  if (f.told !== undefined) {
    if (!isObject(f.told) || !exactKeys(f.told, ['rating', 'medal'], []) || !isInt(f.told.rating) || !isInt(f.told.medal)) return null;
    out.told = { rating: f.told.rating, medal: f.told.medal };
  }
  if (f.loadouts !== undefined) {
    if (!Array.isArray(f.loadouts)) return null;
    out.loadouts = f.loadouts as unknown[];
  }
  if (f.ignore !== undefined) {
    if (!Array.isArray(f.ignore) || !f.ignore.every(isId)) return null;
    out.ignore = f.ignore as number[];
  }
  if (f.chatFilter !== undefined) {
    if (typeof f.chatFilter !== 'boolean') return null;
    out.chatFilter = f.chatFilter;
  }
  if (f.factsSeq !== undefined) {
    if (!Number.isSafeInteger(f.factsSeq) || (f.factsSeq as number) < 0) return null;
    out.factsSeq = f.factsSeq as number;
  }
  return out;
}
