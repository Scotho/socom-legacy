import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { gameClanId } from '../../match/src/gameLobby';
import { JOIN_TYPE, LOBBY_STATUS } from './lobby';
import type { LoadoutProfile, LoadoutSide } from './serviceStore';
import {
  JOIN_PLAYER, JOIN_WATCHER, TOKEN_FLAG_CLAN, TOKEN_FLAG_WATCH, type KeyStore, type SeatFacts, type StoredKey,
  type TicketKeys,
} from './tickets';

/**
 * SA-6 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R5, SA.R12 as amended, SA.R18, SA.R19, SA.R22):
 * central's **game token at the join** -- what a placed game's join, its host's world report and the re-token answer
 * beside the door, minted over SA-4's key set (`tickets.ts`). The token carries who and how (SA.R19): the account's id
 * and full name, the game, the join type, the watch and clan flags, and as seeds the facts the match server's per-seat
 * cache starts from -- the clan's id and tag at the join, the rating and medal, both sides' stored loadouts for the
 * game's map, the ignore list (the seat's ruling 9) -- which central's pushes keep current after (`placement.ts`). No
 * side (SA.R12 as amended), no guest mark (a lobby game seats no guest, `bridge.ts` `join`; the forge's row adds it).
 *
 * **Product track, an adaptation throughout** (OT.R27): the token, its route and its keys' document are ours. Nothing
 * the game does changes here. Research 343 §4-§5 says what the token stands in for: the connect's session and access
 * keys, its flags (mask 1 a watch, mask 2 a clan member) and the DME session's name.
 */

/** The issuer the match server checks (`verifyToken`'s `iss`): central's. An adaptation. */
export const GAME_TOKEN_ISSUER = 's2u-central';

/**
 * SEAT_HELD_ELSEWHERE_STATUS_ADAPTATION (SA.R18; the seat's ruling 1, 2026-10-18): a placed game's join, its host's
 * report or a re-token for an account whose seat another host or room holds -- central issues a token only for an
 * account held nowhere else -- is refused with the original's Fail (-966), which the client draws as every code but -978
 * and -972 (#441; research 343 §5). Today's one process answers such a join and refuses its hello (`ALREADY_SEATED`);
 * a placed game refuses the join itself, so no answer of a placed game is without its pair (SA.R22 (2)). A local game
 * keeps today's path. An adaptation of HARD-SEAT's (an unpublished note), itself one.
 */
export const SEAT_HELD_ELSEWHERE_STATUS_ADAPTATION: number = LOBBY_STATUS.Fail;

/** The re-token's refusals (SA.R22 (5); `POST /lobby/game-token`), in the lobby's own codes. */
export const RETOKEN_STATUS = {
  /** The game ended (it is no longer on the list). */
  gameGone: LOBBY_STATUS.GameNotFound,
  /** The account is refused the game (`banFromGame`: a passed team vote's removal). */
  banned: LOBBY_STATUS.PlayerBanned,
  /** The account holds no seat in the game now (BACK, a join elsewhere, a logoff), or another host holds it. */
  notHeld: SEAT_HELD_ELSEWHERE_STATUS_ADAPTATION,
} as const;

/** The seat a token is minted for. */
export interface TokenSeat {
  game: number;
  /** SA-29: the hostId of the host the game is placed on (the token's `host`). */
  host: string;
  accountId: number;
  /** The account's full name (the store's, never a page's). */
  name: string;
  /** The lobby member's join type (`JOIN_TYPE`). */
  joinType: number;
  /** The game's GenericField3 (its clan id in the low 28 bits). */
  genericField3: number;
  /** The game's map stem (`MP2`), for the loadout seeds. */
  stem: string;
}

/** What the token's seeds are read from: central's store and ladder, as the bridge reads them today. */
export interface GameTokenSources {
  keys: TicketKeys;
  now: () => number;
  /** The account's standing clan (not disbanded) with its tag at the seat (`seatClanTag`), or null. */
  clanOf: (accountId: number) => { id: number; tag: string } | null;
  /** The rating and medal as the server holds them now (`seatToldOf`). */
  toldOf?: (accountId: number) => { rating: number; medal: number };
  /** The stored record of a mission's side (`ServiceStore.loadout`). */
  loadout?: (accountId: number, mission: string, side: LoadoutSide) => LoadoutProfile | null;
  /** The account's ignore list (SVC-17). */
  ignored?: (accountId: number) => readonly number[];
  /** SA-7a (the seat's ruling 6): the facts' stamp (`FactsClock.next`); absent, the seeds go unstamped. */
  factsSeq?: () => number;
  /**
   * OPS-A2 (the account ban, an adaptation): whether the account is actively banned now (`AccountService.banned`); a
   * banned account is minted nothing (`GameTokenRefused`). Absent: no account is refused here.
   */
  banned?: (accountId: number) => boolean;
}

/**
 * OPS-A2: a token refused -- the account actively banned (`GameTokenSources.banned`). `status` is the re-token's own
 * refusal, RETOKEN_STATUS.banned (PlayerBanned, -972). The bridge asks the same question before it seats or mints
 * (`GameBridge.joinGame`, `seatPass`, `retoken`), so this is the mint's last line, never a page's answer.
 */
export class GameTokenRefused extends Error {
  readonly status: number = RETOKEN_STATUS.banned;
  constructor(readonly accountId: number) {
    super(`no game token for a banned account (${accountId})`);
    this.name = 'GameTokenRefused';
  }
}

/** Both sides' stored records of `stem` for an account, `{ side, profile }` (null for a side with none). */
export function sideLoadouts(
  loadout: GameTokenSources['loadout'], accountId: number, stem: string,
): { side: LoadoutSide; profile: LoadoutProfile | null }[] {
  const sides: LoadoutSide[] = ['seal', 'terrorist'];
  return sides.map((side) => ({ side, profile: loadout?.(accountId, stem, side) ?? null }));
}

/** The token minter: the seat's claims and seeds, signed by the active key. */
export class GameTokens {
  constructor(private readonly src: GameTokenSources) {}

  /**
   * The token for `seat`. The flags: mask 1 exactly when the join type is a watch; mask 2 when the game has a clan id
   * and it is the account's own (research 343 §3.1 item 4: online, mask 2 "when the game has a clan id equal to the
   * client's own", `FUN_002e9b30` / `FUN_002e9820` D:L209950-209956).
   */
  mint(seat: TokenSeat): string {
    // OPS-A2: a banned account is minted nothing.
    if (this.src.banned?.(seat.accountId)) throw new GameTokenRefused(seat.accountId);
    const join = seat.joinType === JOIN_TYPE.Spectator ? JOIN_WATCHER : JOIN_PLAYER;
    const clan = this.src.clanOf(seat.accountId);
    const gameClan = gameClanId(seat.genericField3);
    const flags = (join === JOIN_WATCHER ? TOKEN_FLAG_WATCH : 0) | (clan && gameClan !== 0 && clan.id === gameClan ? TOKEN_FLAG_CLAN : 0);
    const facts: SeatFacts = {};
    if (clan) facts.clan = { id: clan.id, tag: clan.tag };
    if (this.src.toldOf) {
      const t = this.src.toldOf(seat.accountId);
      facts.told = { rating: t.rating, medal: t.medal };
    }
    if (this.src.loadout) facts.loadouts = sideLoadouts(this.src.loadout, seat.accountId, seat.stem);
    if (this.src.ignored) facts.ignore = [...this.src.ignored(seat.accountId)];
    if (this.src.factsSeq) facts.factsSeq = this.src.factsSeq();
    return this.src.keys.sign({ game: seat.game, host: seat.host, acct: seat.accountId, name: seat.name, join, flags, facts }, this.src.now());
  }
}

/**
 * The key store's home outside git (SA-4's `KeyStore`, given a home by SA-6): one JSON file, written whole to a sibling
 * and renamed over it, mode 0600 (the private keys are in it) -- honoured on POSIX only: on Windows the file takes its
 * directory's ACL, so keep `DATA_DIR` where only central's service user can read (the batch review's F3, HAZARDS
 * "server"). Never logged; an unreadable file throws naming the file's
 * role only. A file that does not exist loads as empty (the set makes and saves its first key).
 */
export function fileKeyStore(path: string): KeyStore {
  return {
    load(): readonly StoredKey[] | null {
      if (!existsSync(path)) return null;
      let parsed: unknown;
      try { parsed = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Error('gameToken: the token key file is not JSON'); }
      if (!Array.isArray(parsed)) throw new Error('gameToken: the token key file is not a list of keys');
      return parsed as StoredKey[];
    },
    save(keys: readonly StoredKey[]): void {
      const part = `${path}.part`;
      writeFileSync(part, `${JSON.stringify(keys)}\n`, { mode: 0o600 });   // POSIX only; Windows: the directory's ACL
      renameSync(part, path);
    },
  };
}

/** The keys' document's path (SA-4's `publicKeys`; the match server reads it, SA-7). */
export const KEYS_DOCUMENT_PATH = '/.well-known/s2u-keys';

/**
 * `GET /.well-known/s2u-keys`: the accepted public keys (`TicketKeys.publicKeys`). No origin check and no credentials:
 * public keys for the match servers, never a private member. Any other method 405. The release review's M10: sent
 * `no-cache` (a cache in front revalidates every fetch), not `max-age`: central signs with a new key at once on a
 * rotation (`TicketKeys.rotate`), and a host refetches the document when told (`keysChanged`, each welcome:
 * `host/src/keysDocument.ts`) -- a copy cached in between would refuse every new token until it aged out. The
 * document's own `maxAge` (`KEYS_DOCUMENT_MAX_AGE_S`) is unchanged.
 */
export function keysHandler(keys: TicketKeys, now: () => number): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    if ((req.url ?? '').split('?')[0] !== KEYS_DOCUMENT_PATH) return false;
    req.resume();
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD', 'cache-control': 'no-store' });
      res.end();
      return true;
    }
    const body = JSON.stringify(keys.publicKeys(now()));
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' });   // M10: never served stale
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
}
