import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { parseJson, readBody } from './accountHttp';
import { clientAddress } from '../../match/src/server';
import { fitsField, type ServiceStore } from './serviceStore';

/**
 * SVC-05: the server's texts (research 133) -- what three screens of the online path ask the server for, answered with
 * the fields of the original's replies (research 97 §2.4, §9):
 *
 * - **SELECT UNIVERSE** (`dlgNetServerSelect`, ONL-04): the query `FUN_002fb340` sends (LobbyExt 0x03, D:L198737-198746)
 *   is answered by one universe entry per universe (LobbyExt 0x04, read by `FUN_002fdaf0` D:L199953-200104) and the
 *   universe news (Lobby 0xc9, read by `FUN_002fded0` D:L200125-200144); `UpdateServerInfo` (`FUN_00274c00`
 *   D:L121558-121596) shows the selected universe's description, a blank line and the news in SERVER_NEWS.
 * - **USER AGREEMENT** (`dlgUsagePolicy`, ONL-08): `GetPolicyRequest` type 0 (Lobby 0x47, `FUN_002f79f0`
 *   D:L196630-196652) -> the policy in chunks (Lobby 0x48, `FUN_002f7ac0` D:L196655-196712, which joins them until
 *   EndOfText).
 * - **SOCOM II ONLINE**'s MESSAGES (ONL-09): `GetAnnouncements` (Lobby 0x4b, `FUN_002f7710` D:L196520-196540) -> one
 *   announcement (Lobby 0x4d, `FUN_002f77a0` D:L196542-196627), which the client puts at the head of MEDIUS_MOTD.
 *
 * The texts themselves are the owner's (SVC-05's Owner calls; HUMAN_TASKS H73): the universe entries, the news and the
 * policy are read from `texts.json` in the server's data directory, which an empty directory gets as
 * {@link SERVER_TEXTS_PLACEHOLDER}; the announcements are SVC-04's store's.
 * This module never logs.
 */

/** The texts' file in the data directory (beside SVC-04's `services.sqlite`). */
export const SERVER_TEXTS_FILE = 'texts.json';

/**
 * The fields' widths in bytes, our Horizon's (`RT.Common/Constants.cs`: ANNOUNCEMENT_MAXLEN :26, NEWS_MAXLEN :30,
 * POLICY_MAXLEN :31, UNIVERSENAME_MAXLEN :40, UNIVERSEDNS_MAXLEN :41, UNIVERSEDESCRIPTION_MAXLEN :42, UNIVERSE_BSP_MAXLEN
 * :43, UNIVERSE_BSP_NAME_MAXLEN :44, UNIVERSE_EXTENDED_INFO_MAXLEN :45), which the client's reads agree with: the
 * universe entry's name +0x1c:128, DNS +0x9c:128, port +0x11c, description +0x120:256, status, users and max users
 * +0x220/+0x224/+0x228, billing +0x22c:8, billing name +0x234:128, EndOfList +0x2b4, extended info +0x2b5:128
 * (`FUN_002fdaf0`); the news +0x1c:256 and EndOfList +0x11c (`FUN_002fded0`); the policy +0x1c:256 and EndOfText
 * +0x11c (`FUN_002f7ac0`); the announcement from +0x20 (`FUN_002f77a0`, after the AnnouncementID at +0x1c).
 */
export const TEXT_WIDTHS = {
  announcement: 1000,
  news: 256,
  policy: 256,
  universeName: 128,
  universeDns: 128,
  universeDescription: 256,
  universeBilling: 8,
  universeBillingName: 128,
  universeExtendedInfo: 128,
} as const;

/** `MediusUniverseVariableInformationInfoFilter`'s two bits the client sets (`RT.Common/Types.cs:983-996`). */
export const INFO_FILTER = { Universes: 1, News: 2 } as const;

/** `MediusPolicyType` (`RT.Common/Types.cs:266-270`); the client asks for Usage (+0x28 = 0, `FUN_002f79f0`). */
export const POLICY_TYPE = { Usage: 0, Privacy: 1 } as const;

/** The statuses these replies carry, as `MediusCallbackStatus` numbers them (`RT.Common/Types.cs:104, 136-137`). */
export const MEDIUS_TEXT_STATUS = { Success: 0, NoResult: 1, Fail: -966 } as const;

/**
 * The query SELECT UNIVERSE sends (`FUN_002fb340` D:L198737-198746 -> the builder `FUN_0064ad98` D:L561889-561912,
 * LobbyExt, 0x24 bytes): InfoType 3 (both bits: the client counts the query done once the entry list and the news have
 * each ended, `DAT_0044fd80` and `DAT_0044fd88`), CharacterEncoding 2, Language 1. Recorded for the client's port
 * (ONL-04) and the replay of ONL-32; the server answers each bit it is given.
 */
export const UNIVERSE_QUERY = { infoType: INFO_FILTER.Universes | INFO_FILTER.News, characterEncoding: 2, language: 1 } as const;

/** One universe as the owner configures it. */
export interface UniverseConfig {
  /** The SERVER_LIST row's name and SERVER_NAME (+0x1c). */
  name: string;
  /** The first part of SERVER_NEWS (+0x120). */
  description: string;
  /**
   * Where LobbyConnect goes (+0x9c, +0x11c). A browser adaptation: the page connects back to the server that answered
   * when `dns` is empty.
   */
  dns: string;
  port: number;
  /** The entry's Status word (+0x220): the SERVER_LIST row carries `status == 0` (`FUN_002fdaf0`); its meaning is open. */
  status: number;
  /** The row's MAX USERS (+0x228). */
  maxUsers: number;
  /** +0x2b5: the client splits it on space and tab into two words (`FUN_002fdaf0`); their use is not traced. */
  extendedInfo: string;
}

export interface ServerTextsConfig {
  universes: UniverseConfig[];
  /** SELECT UNIVERSE's news (Lobby 0xc9), after the description and a blank line in SERVER_NEWS. */
  news: string;
  /** USER AGREEMENT's text (Usage) and the Privacy policy the client never asks for. */
  policy: { usage: string; privacy: string };
}

/**
 * The texts an empty data directory gets, until whoever runs the server writes their own (HUMAN_TASKS H73, ours): true for any
 * server, whoever runs it, and with no promise made for them. What the privacy text lists is what this server keeps
 * (`serviceStore.ts`'s tables, `../../match/src/replay/files.ts`; the addresses are in the log's lines alone). Status 1 and 256 users are
 * our Horizon's (`MUIS.cs:319`, `:321`); what Sony's universe sent is unobservable. [placeholder] SA-16: the universe's
 * **name** is the owner's -- HUMAN_TASKS, "The universe's name on SELECT UNIVERSE", answered 2026-10-17: "SOCOM 2
 * Legacy" (H250 at the time of writing) -- its description, news and the policies still H73's to write.
 */
export const SERVER_TEXTS_PLACEHOLDER: ServerTextsConfig = {
  universes: [{
    name: 'SOCOM 2 Legacy',
    description: 'Run by the person who invited you.',
    dns: '',
    port: 0,
    status: 1,
    maxUsers: 256,
    extendedInfo: '',
  }],
  news: '',
  policy: {
    usage: 'This server is run by the person who invited you, not by the makers of SOCOM Legacy. There are no written rules here yet. '
      + 'Ask the host what they expect, and who to tell if something goes wrong.',
    privacy: 'This server is run by the person who invited you, not by the makers of SOCOM Legacy.\n\n'
      + 'What it keeps: your account name; your password, only as a hash; your sign-ins that are still open, and saved '
      + 'sign-ins of browsers you asked to remember you; your friend and ignore '
      + 'lists and friend requests; your clans, clan invitations and clan messages; your gear; your match results and statistics; and recordings of matches, if this '
      + 'server makes them.\n\n'
      + 'Its log shows the network address you connect from, together with your account name.\n\n'
      + 'Ask the host who can see this, how long it is kept, and how to have it removed.',
  },
};

/**
 * The texts an empty data directory of a server people run themselves gets (the public edition): the same, but its name in
 * the list, which must not read as ours. "SOCOM 2 Legacy" stays our own server's.
 */
export const PUBLIC_SERVER_TEXTS: ServerTextsConfig = {
  ...SERVER_TEXTS_PLACEHOLDER, universes: SERVER_TEXTS_PLACEHOLDER.universes.map((u) => ({ ...u, name: 'Private server' })),
};

/** One LobbyExt 0x04 entry (`MediusUniverseStatusList_ExtraInfoResponse`), the fields `FUN_002fdaf0` reads. */
export interface UniverseEntry {
  status: number;
  name: string;
  dns: string;
  port: number;
  description: string;
  universeStatus: number;
  userCount: number;
  maxUsers: number;
  billing: string;
  billingName: string;
  extendedInfo: string;
  endOfList: boolean;
}

/** One Lobby 0xc9 reply (`MediusUniverseNewsResponse`). */
export interface NewsChunk { status: number; news: string; endOfList: boolean }

/** One Lobby 0x48 reply (`MediusGetPolicyResponse`). */
export interface PolicyChunk { status: number; policy: string; endOfText: boolean }

/** The Lobby 0x4d reply (`MediusGetAnnouncementsResponse`). */
export interface AnnouncementReply { status: number; announcementId: number; announcement: string; endOfList: boolean }

export interface UniverseReply { universes: UniverseEntry[]; news: NewsChunk[] }

/** A texts file that does not fit the original's fields. */
export class TextsError extends Error {
  constructor(detail: string) {
    super(`${SERVER_TEXTS_FILE}: ${detail}`);
    this.name = 'TextsError';
  }
}

export interface ServerTextsOptions {
  /** SVC-04's store: the announcements. */
  store: ServiceStore;
  /** What an empty data directory gets. Absent: {@link SERVER_TEXTS_PLACEHOLDER}. */
  firstTexts?: ServerTextsConfig;
  /** The clock in ms (tests set it). */
  now?: () => number;
  /**
   * The row's USERS (+0x224): the players logged in now -- `universeUsers` (SA-16, `UNIVERSE_USERS_PLACEHOLDER`). Without
   * it, 0, as our Horizon sends (`MUIS.cs:320`).
   */
  userCount?: () => number;
}

/**
 * SA-16 (the server split; research 147 §6): SELECT UNIVERSE's USERS (+0x224, `FUN_002fdaf0` D:L199953-200104) is the
 * universe's logged-in users -- **central's live lobby sessions** (`RoomService.sessionCount`: an account from its first
 * lobby call to its account session's end -- a logout, a takeover, the session's lifetime, or its idle expiry, up to
 * `SESSION_SILENT_MS_READING` (300 s), so a killed tab stays counted up to 5 minutes -- a player in a host's game
 * included, its session holding the game). Wherever SELECT UNIVERSE is served (central, with its data directory, always
 * with the services), USERS is these sessions: an `?mp` test-room page with no login used to count 1 and now counts 0;
 * a player in the lobby but in no room used to count 0 and now counts 1. The rule chosen, not read: the original's count is unobservable (our Horizon's MUIS sends 0, `MUIS.cs:320`); a
 * capture of the original's SELECT UNIVERSE with a known population, or MUIS's own count read, would settle it.
 * [placeholder]
 */
/** The universe's name `SERVER_TEXTS_PLACEHOLDER` held before SA-16 (an older data directory's `texts.json` may still). */
export const SERVER_TEXTS_OLD_UNIVERSE_NAME = 'PLACEHOLDER UNIVERSE';

export const UNIVERSE_USERS_PLACEHOLDER = "the universe's logged-in users: central's live lobby sessions (the original's count unobservable)" as const;

/**
 * The universe's USERS (`UNIVERSE_USERS_PLACEHOLDER`): the lobby's live sessions -- not the match pages in rooms, nor the
 * hosts' reported users (their players hold lobby sessions already: no double count). The `lobby`-absent branch (the
 * match server's pages) is a guard only: central serves `/texts/*` only with a data directory, which always mounts the
 * services.
 */
export function universeUsers(o: { lobby: { sessionCount(): number } | null | undefined; server: { userCount(): number } }): number {
  return o.lobby ? o.lobby.sessionCount() : o.server.userCount();
}

/**
 * A text cut into replies of `width - 1` bytes of UTF-8 each (the NUL at width - 1, research 97 §1.1), never inside a
 * character; an empty text is one empty reply. Our Horizon cuts at `width` characters and its writer drops the last
 * byte of each full chunk (`MediusGetPolicyResponse.FromText` with `BinaryWriterExt.FixedWidthField`), and sends no
 * reply at all for an empty text: both are its own, not the original's.
 */
export function chunkText(text: string, width: number): string[] {
  const out: string[] = [];
  let part = '';
  let bytes = 0;
  for (const ch of text) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (bytes + n > width - 1) {
      out.push(part);
      part = '';
      bytes = 0;
    }
    part += ch;
    bytes += n;
  }
  if (part !== '' || out.length === 0) out.push(part);
  return out;
}

const KEYS = ['universes', 'news', 'policy'];
const UNIVERSE_KEYS = ['name', 'description', 'dns', 'port', 'status', 'maxUsers', 'extendedInfo'];
const POLICY_KEYS = ['usage', 'privacy'];

/** Checks a whole texts document; throws TextsError. */
export function validateTexts(raw: unknown): ServerTextsConfig {
  const bad = (why: string): never => { throw new TextsError(why); };
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const exactKeys = (v: Record<string, unknown>, keys: string[], what: string): void => {
    const have = Object.keys(v).sort();
    if (have.join() !== [...keys].sort().join()) bad(`${what} has the keys ${have.join(', ')}, not ${keys.join(', ')}`);
  };
  const text = (v: unknown, what: string): string => (typeof v === 'string' && !v.includes('\0') ? v : bad(`${what} is no text`));
  const field = (v: unknown, width: number, what: string, empty = true): string => {
    const t = text(v, what);
    return (empty && t === '') || fitsField(t, width) ? t : bad(`${what} does not fit ${width} bytes`);
  };
  const int = (v: unknown, lo: number, hi: number, what: string): number =>
    (Number.isSafeInteger(v) && (v as number) >= lo && (v as number) <= hi ? v as number : bad(`${what} is not an integer in ${lo}..${hi}`));

  if (!isObject(raw)) bad('not an object');
  const d = raw as Record<string, unknown>;
  exactKeys(d, KEYS, 'the file');
  if (!Array.isArray(d['universes'])) bad('universes is no list');
  const universes = (d['universes'] as unknown[]).map((u, i): UniverseConfig => {
    if (!isObject(u)) bad(`universe ${i} is not an object`);
    const v = u as Record<string, unknown>;
    exactKeys(v, UNIVERSE_KEYS, `universe ${i}`);
    return {
      name: field(v['name'], TEXT_WIDTHS.universeName, `universe ${i} name`, false),
      description: field(v['description'], TEXT_WIDTHS.universeDescription, `universe ${i} description`),
      dns: field(v['dns'], TEXT_WIDTHS.universeDns, `universe ${i} dns`),
      port: int(v['port'], 0, 65535, `universe ${i} port`),
      status: int(v['status'], -0x80000000, 0x7fffffff, `universe ${i} status`),
      maxUsers: int(v['maxUsers'], 0, 0x7fffffff, `universe ${i} maxUsers`),
      extendedInfo: field(v['extendedInfo'], TEXT_WIDTHS.universeExtendedInfo, `universe ${i} extendedInfo`),
    };
  });
  const news = text(d['news'], 'news');
  if (!isObject(d['policy'])) bad('policy is not an object');
  const p = d['policy'] as Record<string, unknown>;
  exactKeys(p, POLICY_KEYS, 'policy');
  return { universes, news, policy: { usage: text(p['usage'], 'policy.usage'), privacy: text(p['privacy'], 'policy.privacy') } };
}

export class ServerTexts {
  private readonly store: ServiceStore;
  private readonly now: () => number;
  private readonly userCount: () => number;

  private constructor(readonly config: ServerTextsConfig, options: ServerTextsOptions) {
    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.userCount = options.userCount ?? (() => 0);
  }

  /**
   * Reads `texts.json` in `dir`; a directory without one gets `firstTexts` written there first (never over
   * an existing file), so the owner's texts are a file to edit, not code. A file that does not fit is refused.
   */
  static open(dir: string, options: ServerTextsOptions): ServerTexts {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, SERVER_TEXTS_FILE);
    try {
      writeFileSync(file, `${JSON.stringify(options.firstTexts ?? SERVER_TEXTS_PLACEHOLDER, null, 2)}\n`, { flag: 'wx' });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));   // the mark some editors write first
    } catch (e) {
      throw new TextsError(`not JSON: ${e instanceof Error ? e.message : 'it does not read'}`);
    }
    return new ServerTexts(validateTexts(raw), options);
  }

  /**
   * True while the texts are still the ones a file comes with, today's or the older ones that called themselves placeholders --
   * each universe's description, the news, the agreement and the privacy text (the server says so at its start). SA-16's review F1: the universe's name is the owner's now, so it is
   * not compared -- a `texts.json` from before or after SA-16 with H73's texts unwritten is the placeholder either way.
   */
  get isPlaceholder(): boolean {
    const p = SERVER_TEXTS_PLACEHOLDER, c = this.config;
    const given = (text: string, ours: string): boolean => text === ours || /^placeholder\b/i.test(text);
    return given(c.news, p.news) && given(c.policy.usage, p.policy.usage) && given(c.policy.privacy, p.policy.privacy)
      && c.universes.length === p.universes.length && c.universes.every((u, i) => given(u.description, p.universes[i]!.description));
  }

  /**
   * SA-16's review F1: a `texts.json` written before the owner named the universe -- its one universe still the old
   * placeholder's name -- which the server never overwrites (`flag: 'wx'`): its start says to edit the name or delete
   * the file to take the owner's.
   */
  get predatesOwnerName(): boolean {
    return this.config.universes.some((u) => u.name === SERVER_TEXTS_OLD_UNIVERSE_NAME);
  }

  /**
   * The universe query: the entries when `infoType` has the Universes bit, the news when it has the News bit. No
   * universe: one NoResult entry that ends the list (`MUIS.cs:345-357`); the news is sent all the same, as MUIS's
   * GetUniverseInformation sends it (`MUIS.cs:420-433`), since the client waits for both halves to end.
   */
  universeInformation(infoType: number): UniverseReply {
    const universes: UniverseEntry[] = [];
    if (infoType & INFO_FILTER.Universes) {
      const users = this.userCount();
      const list = this.config.universes;
      list.forEach((u, i) => universes.push({
        status: MEDIUS_TEXT_STATUS.Success, name: u.name, dns: u.dns, port: u.port, description: u.description,
        universeStatus: u.status, userCount: users, maxUsers: u.maxUsers, billing: '', billingName: '',
        extendedInfo: u.extendedInfo, endOfList: i === list.length - 1,
      }));
      if (list.length === 0) {
        universes.push({
          status: MEDIUS_TEXT_STATUS.NoResult, name: '', dns: '', port: 0, description: '', universeStatus: 0, userCount: 0,
          maxUsers: 0, billing: '', billingName: '', extendedInfo: '', endOfList: true,
        });
      }
    }
    const news: NewsChunk[] = [];
    if (infoType & INFO_FILTER.News) {
      const parts = chunkText(this.config.news, TEXT_WIDTHS.news);
      parts.forEach((t, i) => news.push({ status: MEDIUS_TEXT_STATUS.Success, news: t, endOfList: i === parts.length - 1 }));
    }
    return { universes, news };
  }

  /** GetPolicy: the text in chunks, the last one ending it; a type the original does not name, one Fail (`MediusGetPolicyRequest.cs:57`). */
  policy(type: number): PolicyChunk[] {
    const text = type === POLICY_TYPE.Usage ? this.config.policy.usage : type === POLICY_TYPE.Privacy ? this.config.policy.privacy : null;
    if (text === null) return [{ status: MEDIUS_TEXT_STATUS.Fail, policy: '', endOfText: true }];
    const parts = chunkText(text, TEXT_WIDTHS.policy);
    return parts.map((t, i) => ({ status: MEDIUS_TEXT_STATUS.Success, policy: t, endOfText: i === parts.length - 1 }));
  }

  /**
   * GetAnnouncements: the latest announcement in force now (started, not ended; the latest start, then the latest id),
   * as our Horizon answers with its latest (`MLS.cs:356-399`); none, a success with id 0 and an empty text (`MLS.cs:385-396`).
   * The window is [from, to): an announcement whose end is now is no longer served.
   * With none, the client (`FUN_002f77a0` D:L196542-196627) takes the success: it puts the empty text and its separator
   * (0x3f5808) at the head of MEDIUS_MOTD, so MESSAGES shows an empty line, not its own "No server messages." (0x3f5810,
   * written only on a failure status). That is Horizon's behaviour kept, not the original's, which is unobservable
   * (research 133 §5). [placeholder]
   */
  announcement(): AnnouncementReply {
    const t = this.now();
    const live = this.store.announcements().filter((a) => a.from <= t && (a.to === null || t < a.to));
    const latest = live.reduce<(typeof live)[number] | null>((best, a) =>
      (best === null || a.from > best.from || (a.from === best.from && a.id > best.id) ? a : best), null);
    return latest
      ? { status: MEDIUS_TEXT_STATUS.Success, announcementId: latest.id, announcement: latest.body, endOfList: true }
      : { status: MEDIUS_TEXT_STATUS.Success, announcementId: 0, announcement: '', endOfList: true };
  }
}

// ---- the endpoint ----

export const TEXTS_PATHS = ['/texts/universe', '/texts/policy', '/texts/announcement'] as const;

export interface TextsHttpOptions {
  /** The page origins allowed to call the endpoint, as `accountHttp.ts`'s. */
  allowedOrigins: readonly string[];
  log: (entry: Record<string, unknown>) => void;
  trustProxy?: boolean;
}

/**
 * The texts' endpoint beside the WebSocket, as SVC-03's login endpoint (`accountHttp.ts`): `POST` JSON in and out, the
 * Origin checked before the body is read. A browser adaptation of the console's Medius requests: the transport is ours,
 * the replies' fields are the original's. `/texts/universe` takes `{ infoType }`, `/texts/policy` `{ type }`,
 * `/texts/announcement` `{}`. One log line per request: the operation, the HTTP status, the address.
 */
export function textsHandler(texts: ServerTexts, opts: TextsHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const allowed = new Set(opts.allowedOrigins);
  return (req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!(TEXTS_PATHS as readonly string[]).includes(path)) return false;
    const op = path.slice('/texts/'.length);
    const origin = req.headers.origin;
    const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, opts.trustProxy ?? false);
    const line = (http: number): void => { opts.log({ level: 'info', msg: 'texts', op, http, address }); };
    if (typeof origin !== 'string' || !allowed.has(origin)) {
      res.writeHead(403, { 'cache-control': 'no-store' });
      res.end();
      req.resume();
      line(403);
      return true;
    }
    const cors = { 'access-control-allow-origin': origin, vary: 'Origin', 'cache-control': 'no-store' };
    const answer = (http: number, body: unknown = null): void => {
      res.writeHead(http, body === null ? cors : { ...cors, 'content-type': 'application/json' });
      res.end(body === null ? undefined : JSON.stringify(body));
      line(http);
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' });
      res.end();
      return true;
    }
    if (req.method !== 'POST') { req.resume(); answer(405); return true; }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) { req.resume(); answer(415); return true; }
    void readBody(req).then((raw) => {
      const body = raw === null ? null : parseJson(raw);
      if (!body) { answer(400); return; }
      const int = (k: string): number | null => (Number.isSafeInteger(body[k]) ? body[k] as number : null);
      if (op === 'universe') {
        const infoType = int('infoType');
        if (infoType === null) { answer(400); return; }
        answer(200, texts.universeInformation(infoType));
      } else if (op === 'policy') {
        const type = int('type');
        if (type === null) { answer(400); return; }
        answer(200, { chunks: texts.policy(type) });
      } else {
        answer(200, texts.announcement());
      }
    }).catch((e: unknown) => {
      if (!res.headersSent) answer(500);
      opts.log({ level: 'error', msg: 'texts', op, error: e instanceof Error ? e.name : 'unknown' });
    });
    return true;
  };
}
