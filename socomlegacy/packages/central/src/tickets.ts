import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { REPLAY_ID_PATTERN } from '../../match/src/replay/sidecar';

/**
 * SA-4 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R5, SA.R12 as amended 2026-10-17): central's
 * half of the **game token** -- what crosses to a match server in place of the login's bearer. Research 343 §4 says
 * what it replaces: the original's connect carried the session key and the access key (the token, per join, per
 * player), the join type and the connect's flags (mask 1 a watch, mask 2 a clan member; 343 §3.1 item 4, §1.1), and the
 * DME session's name cut to 11 (`DME_SESSION_NAME_CUT_READING`; the token carries the account's name whole).
 *
 * **Product track, an adaptation throughout** (OT.R27: the services' wire is not the original's): Ed25519 signatures
 * (`node:crypto`), a key set with a `kid` and an overlap at rotation, and the `/.well-known/s2u-keys` document, all
 * ours. Nothing the game does changes here. The route and the minting at a join are SA-6's; this file is the envelope.
 *
 * The layout (the match server's `packages/match/src/ticket.ts` reads the same):
 *   `base64url(header) "." base64url(claims) "." base64url(signature)`, unpadded, the signature Ed25519 over the ASCII
 *   of the first two parts and their dot (as a JWS compact serialization);
 *   header `{ alg: 'EdDSA', kid, typ: 's2u-game' }`;
 *   claims `{ v: 1, iss, game, acct, name, join, flags, iat, exp, facts? }` -- times in milliseconds since the epoch.
 * No side (SA.R12 as amended): the original's join carries only the join type (343 §1.1) and the host console gave the
 * side at the admission (343 §4's last row), so the match server assigns it at the hello.
 *
 * **No key material leaves the store**: never in git, a fixture, a log line or an error's message. Private keys live
 * only in the injected {@link KeyStore} and in this module's memory.
 */

/**
 * The game token's life, from its signing at central's join answer to the match server's check of the hello
 * (343 §7's row). It must cover the page's door connect, bounded by the client's 30 s (`DOOR_CONNECT_WAIT_MS_READING`,
 * 343 §7: `FUN_00617788`'s wait, inside the script's `monitor_timeout`); what Sony's own server allowed an access key
 * is not observable. Chosen, SA-4's policy within that bound: twice the 30 s, so a page that waits out the whole connect
 * window after a slow answer still presents a live token, while a leaked token is dead within a minute. A new join
 * mints a new token, so nothing longer is needed. Named `_PLACEHOLDER` as 343 §7 lists it; SA-6 may revise the figure.
 */
export const GAME_TOKEN_LIFETIME_PLACEHOLDER = 60_000;

/**
 * An adaptation (key hygiene, no original): how long a key stays accepted after `rotate` has replaced it. Longer than
 * the longest token (`GAME_TOKEN_LIFETIME_PLACEHOLDER`) plus the match server's clock skew on both ends, and longer
 * than the document's cache life, so a token signed the instant before a rotation verifies to its expiry on every
 * host. Ten minutes: ten tokens' lives. Its source: SA-4's brief (`docs/plans/briefs/2026-10-18-sa-4-signed-tokens.md`,
 * `rotate(now)`'s named overlap) and the plan's Log of SA-4 (600 000); SA-7c's rotation at central's start keeps it.
 */
export const TOKEN_KEY_OVERLAP_MS = 10 * 60_000;

/**
 * An adaptation (SA-7c; key hygiene, no original): central rotates its game-token key when the active key is at least
 * this old (`TicketKeys.rotateIfOlder`), the key it replaces kept `TOKEN_KEY_OVERLAP_MS`. Seven days: a key signs a week
 * of joins at most; a rotation costs a host one refetch of the key document (the match process's `keysWanted`). At its
 * start, and (SA-29, the mid-lane review's 3.4) on a timer while it runs (`startKeyRotation`): a long-running central
 * keeps no key past its age by more than `TOKEN_KEY_ROTATE_CHECK_MS_ADAPTATION`.
 */
export const TOKEN_KEY_MAX_AGE_ADAPTATION = 7 * 24 * 60 * 60_000;

/**
 * SA-29 (the mid-lane review's 3.4), an adaptation: how often a running central checks its key's age
 * (`startKeyRotation`) -- every overlap (`TOKEN_KEY_OVERLAP_MS`, 10 min), so a key is replaced at most one overlap past
 * `TOKEN_KEY_MAX_AGE_ADAPTATION` (a thousandth of its life), and a check costs nothing but a comparison.
 */
export const TOKEN_KEY_ROTATE_CHECK_MS_ADAPTATION = TOKEN_KEY_OVERLAP_MS;

/**
 * An adaptation: the `/.well-known/s2u-keys` document's cache life, in seconds (an HTTP `max-age`), so a match server
 * refetches at most this often and never per token. Five minutes, half the overlap.
 */
export const KEYS_DOCUMENT_MAX_AGE_S = 300;

/**
 * An adaptation: the longest token either end accepts, in characters -- the claims, with SA-6's frozen facts (the
 * loadouts are the largest), base64url'd. Central refuses to sign past it; the match server refuses one past it before
 * any decoding.
 */
export const TOKEN_MAX_LENGTH = 16_384;

/** The header's algorithm (RFC 8037's name for Ed25519 in a JWS): an adaptation, the services' wire. */
export const GAME_TOKEN_ALG = 'EdDSA';
/** The header's type: a game token, and nothing else this service may sign later, is accepted at a game's door. */
export const GAME_TOKEN_TYP = 's2u-game';
/** The claims' version: a change of the claims' set is a new version the match server refuses until it reads it. */
export const GAME_TOKEN_VERSION = 1;

/**
 * SA-9 (the server split, SA.R21 (d), SA.R24): the **replay grant**'s type -- the same envelope and keys as the game
 * token, another `typ`, so neither is ever taken for the other (`verifyToken` refuses this type, the door's
 * `verifyReplayGrant` every other; as the match package's `ticket.ts`, pinned equal). Its claims are exactly
 * `{ v: 1, iss, host, rid, acct, iat, exp }`: the host (its hostId) that keeps the replay, the replay's id there, the
 * account it is granted to, and its life -- or, MS-6's public grant (MS.R2), `public: true` in place of `acct`
 * (`signPublicReplayGrant`). An adaptation (OT.R27), the services' wire.
 */
export const REPLAY_GRANT_TYP = 's2u-replay';
/** The replay grant's claims' version (as `GAME_TOKEN_VERSION` for the game token). */
export const REPLAY_GRANT_VERSION = 1;
/**
 * REPLAY_GRANT_LIFETIME_ADAPTATION (SA.R24): a replay grant's life from its signing at `POST /replays/grant` to the
 * door's check at the fetch's start (the stream after it is bounded by the idle cut, `REPLAYS_STREAM_IDLE_PLACEHOLDER`,
 * not by the grant). A bound we choose, not an unknown of the original -- the original kept no match: as the game
 * token's 60 s, so a grant the page asked for at Watch still opens after a slow answer while a leaked one is dead within
 * a minute; Watch again mints a new one.
 */
export const REPLAY_GRANT_LIFETIME_ADAPTATION = 60_000;
/** A hostId's form (RFC 7638's thumbprint of the host's Ed25519 key, `directory.ts`): 43 base64url characters. */
const HOST_ID = /^[A-Za-z0-9_-]{43}$/;

/**
 * SA-7h (the server split, SA.R14; a product-track adaptation, no original): the **room token**'s type -- a seat in a
 * host's standing room (the test room's map rooms, `?mp`), the game token's envelope and keys, another `typ`, so it is
 * never taken for a game token or a replay grant (the match server's `verifyRoomToken` refuses every other type).
 * Claims exactly `{ v: 1, iss, host, room, name, iat, exp }` and, for a signed-in account, `acct` -- a typed-name guest's
 * has none (no account is made for it: OT.R55's guests are the forge's only, FG.R21). `host` (the review's F2, as the
 * replay grant's) is the hostId of the host whose room it seats: the standing process checks it against its own.
 */
export const ROOM_TOKEN_TYP = 's2u-room';
/** The room token's claims' version. */
export const ROOM_TOKEN_VERSION = 1;
/**
 * ROOM_TOKEN_LIFETIME_ADAPTATION: a room token's life from `POST /lobby/room-pass` to the standing room's check of the
 * hello -- the game token's 60 s (`GAME_TOKEN_LIFETIME_PLACEHOLDER`), a bound we choose: the page asks a pass right
 * before it opens the socket, and every reconnect asks again.
 */
export const ROOM_TOKEN_LIFETIME_ADAPTATION = 60_000;
/** A standing room's key (`MP<n>/classic`, the match server's own key for a classic map room), as the token names it. */
export const ROOM_KEY = /^MP\d{1,2}\/classic$/;
/** The longest name a room token carries (a typed guest name's bound on `POST /lobby/room-pass`, an adaptation). */
export const ROOM_TOKEN_NAME_MAX = 32;

/**
 * SA-7i P2 (the server split, SA.R14; FG.R20, FG.R21, OT.R55; a product-track adaptation, no original): the **forge
 * token**'s type -- a seat in a forge lobby placed on a host, the game token's envelope and keys, another `typ`, so it is
 * never taken for a game token, a room token or a replay grant. Claims exactly `{ v: 1, iss, host, game, acct, name,
 * watch, lobbyHost, iat, exp }`: `host` the hostId the lobby runs on, `game` its numeric id there, `acct` the seat's
 * account -- an OT.R55 guest's negative id too (FG-28's guests sit in the forge's lobbies and only there), never 0 --,
 * `watch` the join (1 a spectator), `lobbyHost` whether the seat is the lobby's host's account (the star and the hand-on
 * only, never a side: central's `hostAccount`), `hostTicket` whether it proved the lobby's host by its host ticket
 * (seated as central seats a host-ticket hello: the SEALs and the star), `canHost` central's one-lobby-a-host rule at the
 * signing (the driver's `mayHost` reads it: SA-7i P5). Central signs one only after its registry's gates
 * (`forgeLobby.ts`).
 */
export const FORGE_TOKEN_TYP = 's2u-forge';
/** The forge token's claims' version. */
export const FORGE_TOKEN_VERSION = 1;
/** FORGE_TOKEN_LIFETIME_ADAPTATION: a forge token's life, the game token's 60 s (`GAME_TOKEN_LIFETIME_PLACEHOLDER`). */
export const FORGE_TOKEN_LIFETIME_ADAPTATION = 60_000;
/** The longest name a forge token carries (a persona's, or FG-28's `Guest-<n>`), an adaptation. */
export const FORGE_TOKEN_NAME_MAX = 64;

/** The join type (343 §1.1: JoinType, 1 when watching). */
export const JOIN_PLAYER = 0;
export const JOIN_WATCHER = 1;
/** The connect's flags (343 §3.1 item 4, §4): mask 1 a watch -- the same test as the join type's -- and mask 2 a clan member. */
export const TOKEN_FLAG_WATCH = 1;
export const TOKEN_FLAG_CLAN = 2;

/**
 * The seat's frozen facts (SA.R12): what the bridge reads from central today at the hello and the launch, frozen at the
 * join so the match server seats from the token alone. Typed here, filled by SA-6. Not a side: the clan's id and tag
 * are the joiner's claim (343 §4: mask 2's), from which the match server applies the game's clan side rule itself.
 */
export interface SeatFacts {
  /** The account's standing clan at the join (`clanOf`), or absent for none. */
  clan?: { id: number; tag: string };
  /** The rating and medal told at the join (`toldOf`). */
  told?: { rating: number; medal: number };
  /** The stored loadouts, in the store's own JSON form (SA-6 settles the shape). */
  loadouts?: unknown[];
  /** The ignore list: the account ids this seat ignores (SVC-17). */
  ignore?: number[];
  /** The chat filter's state. */
  chatFilter?: boolean;
  /**
   * SA-7a (the seat's ruling 6): the facts' stamp -- central's `FactsClock`, newer for every fact it sends, the token's
   * seeds and the pushes alike -- so the match server keeps the newest of each.
   */
  factsSeq?: number;
}

/** What a join hands `sign`: the seat. Central adds `v`, `iss`, `iat` and `exp`. */
export interface GameTokenSeat {
  /** The game's id: the door's path and the lobby's `mediusWorldId`, one id (343 §4). */
  game: number;
  /**
   * SA-29 (the mid-lane review's 3.5): the hostId of the host the game is placed on -- its match process refuses a token
   * naming another (as the room, replay and forge tokens name theirs). A claim the verifier requires: protocol 7 is
   * unreleased, so no older host reads it.
   */
  host: string;
  /** The account's id. */
  acct: number;
  /** The account's full name (343 §4: the original cut it to 11 for DME; the token carries it whole). */
  name: string;
  /** 0 a player, 1 a watcher (343 §1.1). */
  join: 0 | 1;
  /** `TOKEN_FLAG_WATCH` (set exactly when `join` is 1) and `TOKEN_FLAG_CLAN`. */
  flags: number;
  facts?: SeatFacts;
}

/** The signed claims, as the match server returns them. */
export interface GameTokenClaims extends GameTokenSeat {
  v: 1;
  iss: string;
  /** Signed at, ms since the epoch. */
  iat: number;
  /** Expires at, ms since the epoch: `iat + GAME_TOKEN_LIFETIME_PLACEHOLDER`. */
  exp: number;
}

/** SA-9: what `POST /replays/grant` hands `signReplayGrant`. Central adds `v`, `iss`, `iat` and `exp`. */
export interface ReplayGrantSeat {
  /** The hostId of the host that keeps the replay (the listing's `host`). */
  host: string;
  /** The replay's id on that host (`REPLAY_ID_PATTERN`). */
  rid: string;
  /** The account granted the fetch: one of the replay's `accounts`. */
  acct: number;
}

/** SA-9: a replay grant's signed claims, exactly these. */
export interface ReplayGrantClaims extends ReplayGrantSeat {
  v: 1;
  iss: string;
  iat: number;
  /** `iat + REPLAY_GRANT_LIFETIME_ADAPTATION`. */
  exp: number;
}

/**
 * MS-6 (the match stats plan; MS.R2, the owner 2026-11-07: every replay public, down to the host's door): what central's
 * public fetch (`GET /replays/<id>`, `replay/http.ts`) hands `signPublicReplayGrant` -- the host and the replay, no account.
 */
export type PublicReplayGrantSeat = Omit<ReplayGrantSeat, 'acct'>;

/** MS-6: a public replay grant's signed claims, exactly these: `public: true` in place of `acct`. */
export interface PublicReplayGrantClaims extends PublicReplayGrantSeat {
  v: 1;
  iss: string;
  public: true;
  iat: number;
  exp: number;
}

/** SA-7h: what `POST /lobby/room-pass` hands `signRoomToken`. Central adds `v`, `iss`, `iat` and `exp`. */
export interface RoomTokenSeat {
  /** The standing room's key (`ROOM_KEY`). */
  room: string;
  /** The hostId of the host whose room it is (the review's F2). */
  host: string;
  /** The seat's name: the account's persona name, or the guest's typed name. */
  name: string;
  /** The signed-in account's id; absent for a typed-name guest (no account). */
  acct?: number;
}

/** SA-7i P2: what a forge lobby's join hands `signForgeToken`. Central adds `v`, `iss`, `iat` and `exp`. */
export interface ForgeTokenSeat {
  /** The hostId the lobby runs on. */
  host: string;
  /** The lobby's numeric game id on that host (its door's `/g/<game>`). */
  game: number;
  /** The seat's account: a stored account's id from 1, or an OT.R55 guest's negative id; never 0. */
  acct: number;
  name: string;
  /** The join: 1 a spectator. */
  watch: 0 | 1;
  /** Whether the seat is the lobby's host's account: the star and the hand-on only, never a side. */
  lobbyHost: boolean;
  /** SA-7i P5: whether it proved the lobby's host by its host ticket: seated as central's host-ticket hello (the SEALs and the star). */
  hostTicket: boolean;
  /** SA-7i P5: whether the account may take the lobby on (it hosts no lobby at the signing): the driver's `mayHost`. */
  canHost: boolean;
  /**
   * SA-7i's last re-check: the lobby's lock epoch at the signing (0: open). A locked host seats a token of its current
   * epoch -- signed under that lock, so past central's password gate -- with no clock compared.
   */
  lockEpoch: number;
  /**
   * SA-7i's re-check (F4): whether central had admitted the account to the lobby at the signing (FG-48a: for the lobby's
   * life) -- a locked host seats it whatever the lock's epoch, so no admitted list is pushed. A claim the verifier
   * requires (protocol 7 is unreleased).
   */
  admitted: boolean;
}

/** SA-7i P2: a forge token's signed claims, exactly these. */
export interface ForgeTokenClaims extends ForgeTokenSeat { v: 1; iss: string; iat: number; exp: number }

/** SA-7h: a room token's signed claims, exactly these. */
export interface RoomTokenClaims extends RoomTokenSeat {
  v: 1;
  iss: string;
  iat: number;
  /** `iat + ROOM_TOKEN_LIFETIME_ADAPTATION`. */
  exp: number;
}

/** A private key as the store holds it (an Ed25519 JWK with its private scalar `d`). Never logged, never in git. */
export interface PrivateJwk { kty: 'OKP'; crv: 'Ed25519'; x: string; d: string }
/** One key of the set, as stored: `retires` null for the active key, else the instant it stops being accepted. */
export interface StoredKey { kid: string; created: number; retires: number | null; jwk: PrivateJwk }
/** The key store, injected (SA-6 gives it a home outside git): a function pair. `load` answers null for an empty store. */
export interface KeyStore { load(): readonly StoredKey[] | null; save(keys: readonly StoredKey[]): void }

/** One accepted key in the document: a public JWK (RFC 8037), its `kid`, and its retire time when it has one. */
export interface PublicJwk { kty: 'OKP'; crv: 'Ed25519'; x: string; kid: string; alg: 'EdDSA'; use: 'sig'; retires?: number }
/** The body of `/.well-known/s2u-keys`: the accepted keys and the cache life in seconds. */
export interface PublicKeyDocument { keys: PublicJwk[]; maxAge: number }

/** A store in memory, for the tests (and a dev server with no disk): `saves` counts the saves; `peek` the last saved. */
export function memoryKeyStore(initial?: readonly StoredKey[]): KeyStore & { saves: number; peek(): StoredKey[] | null } {
  let held: StoredKey[] | null = initial ? initial.map(copyStored) : null;
  const store = {
    saves: 0,
    load: (): StoredKey[] | null => (held ? held.map(copyStored) : null),
    save: (keys: readonly StoredKey[]): void => { held = keys.map(copyStored); store.saves += 1; },
    peek: (): StoredKey[] | null => (held ? held.map(copyStored) : null),
  };
  return store;
}

const copyStored = (k: StoredKey): StoredKey => ({ ...k, jwk: { ...k.jwk } });

/** RFC 7638's thumbprint of an Ed25519 public key: the required members in lexical order, SHA-256, base64url. */
function thumbprint(x: string): string {
  return createHash('sha256').update(JSON.stringify({ crv: 'Ed25519', kty: 'OKP', x })).digest('base64url');
}

interface LiveKey { kid: string; created: number; retires: number | null; jwk: PrivateJwk; key: KeyObject; x: string }

/** The store's own error: names what is wrong, never a key's bytes. */
const unreadable = (what: string): Error => new Error(`tickets: the key store is unreadable (${what})`);

function readStored(k: unknown): LiveKey {
  if (!k || typeof k !== 'object') throw unreadable('a key that is not an object');
  const s = k as Partial<StoredKey>;
  if (typeof s.kid !== 'string' || !Number.isSafeInteger(s.created) || !(s.retires === null || Number.isSafeInteger(s.retires))) {
    throw unreadable('a key without its kid, created or retire time');
  }
  const jwk = s.jwk;
  if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string' || typeof jwk.d !== 'string') {
    throw unreadable(`key ${s.kid}: not an Ed25519 private key`);
  }
  let key: KeyObject;
  let x: string;
  try {
    key = createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', x: jwk.x, d: jwk.d }, format: 'jwk' });
    x = (createPublicKey(key).export({ format: 'jwk' }) as { x: string }).x;
  } catch {
    throw unreadable(`key ${s.kid}: its private key does not import`);           // node's own message is not repeated
  }
  if (x !== jwk.x || thumbprint(x) !== s.kid) throw unreadable(`key ${s.kid}: its kid or public half does not match its private key`);
  return { kid: s.kid, created: s.created!, retires: s.retires!, jwk: { kty: 'OKP', crv: 'Ed25519', x, d: jwk.d }, key, x };
}

function makeKey(now: number): LiveKey {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const { x } = publicKey.export({ format: 'jwk' }) as { x: string };
  const { d } = privateKey.export({ format: 'jwk' }) as { d: string };
  return { kid: thumbprint(x), created: now, retires: null, jwk: { kty: 'OKP', crv: 'Ed25519', x, d }, key: privateKey, x };
}

/** A seat refused by `sign`: names the field, never a key. */
const badSeat = (what: string): Error => new Error(`tickets: refused to sign a game token: ${what}`);

const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1;
const isInt = (n: unknown): n is number => Number.isSafeInteger(n);

/** The seat's facts, copied field by field: what is not a fact SA.R12 lists is not signed. */
function copyFacts(f: SeatFacts): SeatFacts {
  if (!f || typeof f !== 'object' || Array.isArray(f)) throw badSeat('facts is not an object');
  const out: SeatFacts = {};
  if (f.clan !== undefined) {
    if (!f.clan || !isId(f.clan.id) || typeof f.clan.tag !== 'string') throw badSeat('facts.clan');
    out.clan = { id: f.clan.id, tag: f.clan.tag };
  }
  if (f.told !== undefined) {
    if (!f.told || !isInt(f.told.rating) || !isInt(f.told.medal)) throw badSeat('facts.told');
    out.told = { rating: f.told.rating, medal: f.told.medal };
  }
  if (f.factsSeq !== undefined) {
    if (!Number.isSafeInteger(f.factsSeq) || f.factsSeq < 0) throw badSeat('facts.factsSeq');
    out.factsSeq = f.factsSeq;
  }
  if (f.loadouts !== undefined) {
    if (!Array.isArray(f.loadouts)) throw badSeat('facts.loadouts');
    out.loadouts = JSON.parse(JSON.stringify(f.loadouts)) as unknown[];
  }
  if (f.ignore !== undefined) {
    if (!Array.isArray(f.ignore) || !f.ignore.every(isId)) throw badSeat('facts.ignore');
    out.ignore = [...f.ignore];
  }
  if (f.chatFilter !== undefined) {
    if (typeof f.chatFilter !== 'boolean') throw badSeat('facts.chatFilter');
    out.chatFilter = f.chatFilter;
  }
  return out;
}

const b64json = (v: unknown): string => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');

/**
 * Central's key set: the active key, which signs, and the keys still accepted after a rotation, each until its retire
 * time. Opened from the store (a key made and saved when the store is empty); saved at each rotation.
 */
export class TicketKeys {
  private keys: LiveKey[];

  private constructor(private readonly store: KeyStore, keys: LiveKey[], private readonly iss: string) { this.keys = keys; }

  /** Opens the set held by `store`, or makes its first key and saves it. Throws, naming no key's bytes, on a bad store. */
  static open(store: KeyStore, now: number, iss: string): TicketKeys {
    const held = store.load();
    if (held === null || held.length === 0) {
      const set = new TicketKeys(store, [makeKey(now)], iss);
      set.save();
      return set;
    }
    if (!Array.isArray(held as unknown)) throw unreadable('not a list of keys');
    const keys = held.map(readStored);
    if (new Set(keys.map((k) => k.kid)).size !== keys.length) throw unreadable('a kid held twice');
    if (keys.filter((k) => k.retires === null).length !== 1) throw unreadable('not exactly one active key');
    return new TicketKeys(store, keys, iss);
  }

  private get active(): LiveKey { return this.keys.find((k) => k.retires === null)!; }

  /** The active key's `kid`. */
  get activeKid(): string { return this.active.kid; }

  /** SA-7c: when the active key was made (`rotateIfOlder`'s age). */
  get activeCreated(): number { return this.active.created; }

  /**
   * SA-7c: rotates (`rotate`) when the active key is at least `maxAgeMs` old at `now`
   * (`TOKEN_KEY_MAX_AGE_ADAPTATION` at central's start); answers whether it did. A younger key is kept and nothing is saved.
   */
  rotateIfOlder(now: number, maxAgeMs: number): boolean {
    if (now - this.active.created < maxAgeMs) return false;
    this.rotate(now);
    return true;
  }

  /**
   * Makes a new active key; the one it replaces stays accepted until `now + TOKEN_KEY_OVERLAP_MS`. Keys already retired
   * at `now` leave the set and the store. Saves, and answers the new `kid`. SA-29's review F2: the new set is saved
   * first and held only once saved -- a save that throws leaves the set as it was (the old key still signing), so no
   * key ever signs that a restart would not hold.
   */
  rotate(now: number): string {
    const fresh = makeKey(now);
    const next = this.keys
      .map((k) => (k.retires === null ? { ...k, retires: now + TOKEN_KEY_OVERLAP_MS } : k))
      .filter((k) => k.retires! > now);
    next.push(fresh);
    this.save(next);
    this.keys = next;
    return fresh.kid;
  }

  /**
   * Signs `seat` as a game token at `now`, by the active key, for `GAME_TOKEN_LIFETIME_PLACEHOLDER`. Only the claims
   * the layout names are signed -- a side handed in is dropped (SA.R12 as amended). Throws on a seat the match server
   * would refuse; the message names the field, never a key.
   */
  sign(seat: GameTokenSeat, now: number): string {
    if (!isInt(seat.game)) throw badSeat('game');
    if (typeof seat.host !== 'string' || !HOST_ID.test(seat.host)) throw badSeat('host');   // SA-29
    if (!isId(seat.acct)) throw badSeat('acct');
    if (typeof seat.name !== 'string' || seat.name.length === 0) throw badSeat('name');
    if (seat.join !== JOIN_PLAYER && seat.join !== JOIN_WATCHER) throw badSeat('join');
    if (!isInt(seat.flags) || (seat.flags & ~(TOKEN_FLAG_WATCH | TOKEN_FLAG_CLAN)) !== 0) throw badSeat('flags');
    if ((seat.flags & TOKEN_FLAG_WATCH) !== seat.join) throw badSeat('the watch flag and the join type disagree');
    if (!isInt(now)) throw badSeat('the time');
    const claims: GameTokenClaims = {
      v: GAME_TOKEN_VERSION, iss: this.iss, game: seat.game, host: seat.host, acct: seat.acct, name: seat.name, join: seat.join, flags: seat.flags,
      iat: now, exp: now + GAME_TOKEN_LIFETIME_PLACEHOLDER,
    };
    if (seat.facts !== undefined) claims.facts = copyFacts(seat.facts);
    const active = this.active;
    const input = `${b64json({ alg: GAME_TOKEN_ALG, kid: active.kid, typ: GAME_TOKEN_TYP })}.${b64json(claims)}`;
    const token = `${input}.${sign(null, Buffer.from(input, 'ascii'), active.key).toString('base64url')}`;
    if (token.length > TOKEN_MAX_LENGTH) throw badSeat(`the token is longer than ${TOKEN_MAX_LENGTH} characters`);
    return token;
  }

  /**
   * SA-9 (SA.R24): signs a **replay grant** at `now`, by the active key, for `REPLAY_GRANT_LIFETIME_ADAPTATION` -- the
   * right of `acct` to fetch the replay `rid` from the host `host` (its hostId). The caller (`POST /replays/grant`) has
   * already found the replay listed for that account on that host. Throws on a grant the door would refuse; the message
   * names the field, never a key.
   */
  signReplayGrant(grant: ReplayGrantSeat, now: number): string {
    const refuse = (what: string): Error => new Error(`tickets: refused to sign a replay grant: ${what}`);
    if (typeof grant.host !== 'string' || !HOST_ID.test(grant.host)) throw refuse('host');
    if (typeof grant.rid !== 'string' || !REPLAY_ID_PATTERN.test(grant.rid)) throw refuse('rid');
    if (!isId(grant.acct)) throw refuse('acct');
    if (!isInt(now)) throw refuse('the time');
    const claims: ReplayGrantClaims = {
      v: REPLAY_GRANT_VERSION, iss: this.iss, host: grant.host, rid: grant.rid, acct: grant.acct, iat: now, exp: now + REPLAY_GRANT_LIFETIME_ADAPTATION,
    };
    const active = this.active;
    const input = `${b64json({ alg: GAME_TOKEN_ALG, kid: active.kid, typ: REPLAY_GRANT_TYP })}.${b64json(claims)}`;
    return `${input}.${sign(null, Buffer.from(input, 'ascii'), active.key).toString('base64url')}`;
  }

  /**
   * MS-6 (MS.R2; the spec's B4): signs a **public replay grant** at `now`, by the active key, for
   * `REPLAY_GRANT_LIFETIME_ADAPTATION` -- the existing grant with `public: true` in place of `acct`: the right of any
   * caller to fetch the replay `rid` from the host `host`. The caller (the public fetch) has already found the replay on
   * that host. Throws on a grant the door would refuse; the message names the field, never a key.
   */
  signPublicReplayGrant(grant: PublicReplayGrantSeat, now: number): string {
    const refuse = (what: string): Error => new Error(`tickets: refused to sign a public replay grant: ${what}`);
    if (typeof grant.host !== 'string' || !HOST_ID.test(grant.host)) throw refuse('host');
    if (typeof grant.rid !== 'string' || !REPLAY_ID_PATTERN.test(grant.rid)) throw refuse('rid');
    if (!isInt(now)) throw refuse('the time');
    const claims: PublicReplayGrantClaims = {
      v: REPLAY_GRANT_VERSION, iss: this.iss, host: grant.host, rid: grant.rid, public: true, iat: now, exp: now + REPLAY_GRANT_LIFETIME_ADAPTATION,
    };
    const active = this.active;
    const input = `${b64json({ alg: GAME_TOKEN_ALG, kid: active.kid, typ: REPLAY_GRANT_TYP })}.${b64json(claims)}`;
    return `${input}.${sign(null, Buffer.from(input, 'ascii'), active.key).toString('base64url')}`;
  }

  /**
   * SA-7i P2: signs a forge lobby's seat as a forge token (`FORGE_TOKEN_TYP`) at `now`, by the active key, for
   * `FORGE_TOKEN_LIFETIME_ADAPTATION`. Throws on a seat the match server would refuse (the message names the field).
   */
  signForgeToken(seat: ForgeTokenSeat, now: number): string {
    const refuse = (what: string): Error => new Error(`tickets: refused to sign a forge token: ${what}`);
    if (typeof seat.host !== 'string' || !HOST_ID.test(seat.host)) throw refuse('host');
    if (!isId(seat.game)) throw refuse('game');
    if (!isInt(seat.acct) || seat.acct === 0) throw refuse('acct');
    if (typeof seat.name !== 'string' || seat.name.length === 0 || seat.name.length > FORGE_TOKEN_NAME_MAX) throw refuse('name');
    if (seat.watch !== 0 && seat.watch !== 1) throw refuse('watch');
    if (typeof seat.lobbyHost !== 'boolean') throw refuse('lobbyHost');
    if (typeof seat.hostTicket !== 'boolean') throw refuse('hostTicket');
    if (typeof seat.canHost !== 'boolean') throw refuse('canHost');
    if (!isInt(seat.lockEpoch) || seat.lockEpoch < 0) throw refuse('lockEpoch');
    if (typeof seat.admitted !== 'boolean') throw refuse('admitted');
    if (!isInt(now)) throw refuse('the time');
    const claims: ForgeTokenClaims = {
      v: FORGE_TOKEN_VERSION, iss: this.iss, host: seat.host, game: seat.game, acct: seat.acct, name: seat.name, watch: seat.watch,
      lobbyHost: seat.lobbyHost, hostTicket: seat.hostTicket, canHost: seat.canHost, lockEpoch: seat.lockEpoch, admitted: seat.admitted, iat: now, exp: now + FORGE_TOKEN_LIFETIME_ADAPTATION,
    };
    const active = this.active;
    const input = `${b64json({ alg: GAME_TOKEN_ALG, kid: active.kid, typ: FORGE_TOKEN_TYP })}.${b64json(claims)}`;
    return `${input}.${sign(null, Buffer.from(input, 'ascii'), active.key).toString('base64url')}`;
  }

  /**
   * SA-7h: signs a standing room's seat as a room token (`ROOM_TOKEN_TYP`) at `now`, by the active key, for
   * `ROOM_TOKEN_LIFETIME_ADAPTATION`. Throws on a seat the match server would refuse (the message names the field).
   */
  signRoomToken(seat: RoomTokenSeat, now: number): string {
    const refuse = (what: string): Error => new Error(`tickets: refused to sign a room token: ${what}`);
    if (typeof seat.room !== 'string' || !ROOM_KEY.test(seat.room)) throw refuse('room');
    if (typeof seat.host !== 'string' || !HOST_ID.test(seat.host)) throw refuse('host');
    if (typeof seat.name !== 'string' || seat.name.length === 0 || seat.name.length > ROOM_TOKEN_NAME_MAX) throw refuse('name');
    if (seat.acct !== undefined && !isId(seat.acct)) throw refuse('acct');
    if (!isInt(now)) throw refuse('the time');
    const claims: RoomTokenClaims = {
      v: ROOM_TOKEN_VERSION, iss: this.iss, host: seat.host, room: seat.room, name: seat.name, ...(seat.acct !== undefined ? { acct: seat.acct } : {}),
      iat: now, exp: now + ROOM_TOKEN_LIFETIME_ADAPTATION,
    };
    const active = this.active;
    const input = `${b64json({ alg: GAME_TOKEN_ALG, kid: active.kid, typ: ROOM_TOKEN_TYP })}.${b64json(claims)}`;
    return `${input}.${sign(null, Buffer.from(input, 'ascii'), active.key).toString('base64url')}`;
  }

  /**
   * The body of `/.well-known/s2u-keys` at `now`: each key accepted at `now` (the active one, and each replaced one
   * before its retire time) as a public JWK with its `kid` and `retires`, and the cache life. A pure function of the
   * set; the route is SA-6's. Never a private member.
   */
  publicKeys(now: number): PublicKeyDocument {
    const keys = this.keys
      .filter((k) => k.retires === null || now < k.retires)
      .map((k): PublicJwk => ({ kty: 'OKP', crv: 'Ed25519', x: k.x, kid: k.kid, alg: 'EdDSA', use: 'sig', ...(k.retires === null ? {} : { retires: k.retires }) }));
    return { keys, maxAge: KEYS_DOCUMENT_MAX_AGE_S };
  }

  private save(keys: readonly LiveKey[] = this.keys): void {
    this.store.save(keys.map((k) => ({ kid: k.kid, created: k.created, retires: k.retires, jwk: { ...k.jwk } })));
  }
}

/**
 * SA-29 (the mid-lane review's 3.4): a running central's key rotation -- every `TOKEN_KEY_ROTATE_CHECK_MS_ADAPTATION`,
 * the active key replaced when it is `TOKEN_KEY_MAX_AGE_ADAPTATION` old (`rotateIfOlder`), the one it replaces kept for
 * `TOKEN_KEY_OVERLAP_MS`: a token signed the instant before verifies to its expiry on every host, which refetches the
 * document for the new key's id at its first token (`keysWanted`). The timer is unref'd; `stop` clears it.
 *
 * SA-29's review: `onRotated` is told the new key's id once the rotation is saved (F1: central's `keysChanged` to every
 * live host, which refetches at once rather than at the first token by the new key); a save that fails is logged, the
 * old key kept signing (`rotate` holds nothing it did not save), and the next check tries again (F2).
 */
export function startKeyRotation(
  keys: TicketKeys,
  o: { now: () => number; log?: (line: Record<string, unknown>) => void; onRotated?: (kid: string) => void },
): { stop(): void } {
  const timer = setInterval(() => {
    let rotated = false;
    try {
      rotated = keys.rotateIfOlder(o.now(), TOKEN_KEY_MAX_AGE_ADAPTATION);
    } catch (e) {
      o.log?.({ level: 'error', msg: 'token key not rotated: its save failed', kid: keys.activeKid, error: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (!rotated) return;
    o.log?.({ level: 'info', msg: 'token key rotated', kid: keys.activeKid });
    try { o.onRotated?.(keys.activeKid); } catch (e) {
      o.log?.({ level: 'error', msg: 'token key rotated: its announcement failed', kid: keys.activeKid, error: e instanceof Error ? e.message : String(e) });
    }
  }, TOKEN_KEY_ROTATE_CHECK_MS_ADAPTATION);
  (timer as { unref?: () => void }).unref?.();
  return { stop: () => clearInterval(timer) };
}

