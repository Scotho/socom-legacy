import { localZoneOffset, MEDIUS_STATUS, moderationWords, USAGE_POLICY_QUERY, USAGE_POLICY_RETRIEVING, type UsagePolicyService } from '@s2u/ui';
import { PERSONA_NAME_MAX, PERSONA_PASSWORD_MAX, type Settings } from '@s2u/card';
import { AGREEMENT_CONTENT_CHANGE, AGREEMENT_DECLINE_QUESTION, AGREEMENT_TITLE, agreementTextOf, pagePolicyService } from '../../modern/agreement/agreement';
import { LOGOFF_NO, LOGOFF_QUESTION, LOGOFF_YES } from '../../modern/logoff';
import { keyOf, personaNameProblem, type ProfileCardEdits } from '../../modern/profile/cardEdits';
import { pageSession, type ModernSession } from '../../modern/session';
import { dropKicked, kicked } from '../../kickedMark';
import { chooseRemember, rememberChoice } from '../../rememberChoice';
import { pageSettings } from '../../pageStore';
import { linkedWire } from '../../linkedWire';
import type { Adapters, PrivacyNotice, QuickSignIn } from '../state';

/**
 * The console launcher's session (slice 2, part e): the page's modern session (`../../modern/session` `pageSession`, over
 * the original page's account client at the page's own origin) behind the SignInDialog. Signed in is the session's
 * `signed-in` only: a login leaves it in `agreement` -- the USER AGREEMENT, real, before SOCOM II ONLINE (MU-13a; the
 * original's `dlgUsagePolicy` after every login) -- until Accept (`accept()`); Decline asks the original's #763 question
 * and Yes signs out (`../../modern/agreement/agreement`'s words and text reader, `agreementTextOf` over the original page's
 * policy client). A refusal is said in the session's words (`SignInError.message`, never a status number). The name and
 * the password are held to the card's persona caps (`PERSONA_NAME_MAX` 14, `PERSONA_PASSWORD_MAX` 12, as
 * the retired modern sign-in panel held them, CX-25). Sign-out asks the original's #793 with No first (`../../modern/logoff`).
 *
 * **PERSONA-PERSIST (a) (MISSION OT.R61, the owner, 2026-10-17).** Where the card is the console's (`deps.card`: the
 * launcher; over a game page the card is the game's and none is given), "Remember me" is offered, ticked by default:
 * - a sign-in ticked goes through the session's remember service (`savePassword: true`, the credentials included,
 *   SVC-03a step 1), and its success files the persona through the card package's one writer (`PersonaCard.saveLogin`,
 *   `../../modern/profile/cardEdits` `setPersonaLogin`) with SAVE PASSWORD: YES and the typed password -- of which
 *   `personaFromLogin` keeps the length alone; unticked, the plain service (`savePassword: false`, omitted) and NO filed;
 * - the launcher's load tries the card's persona of this server (`deps.here`: the universe's HOST and PORT) with
 *   SAVEPASSWORD 1 once, by the quick sign-in (step 2): success the agreement, as every sign-in, nothing filed (the
 *   record holds YES already); -978 (the cookie gone) the password asked once, the persona chosen (step 4), and NO
 *   filed so no later load tries again (the review's F1); any other refusal the dialog's words (`quick`);
 * - Sign out keeps the token (step 5: the original's logoff kept SAVE PASSWORD) and the card's flag; "Forget this
 *   device" posts `forget: true` (step 6) and files NO -- SAVEPASSWORD 0, the length 0.
 * A record the card holds for this server is filed in place. A ticked sign-in of a name the card does not hold (Add
 * new) files a new record (fold A: `rememberNewPersona`, as the original's LOGIN files a name its form had not seen --
 * GENDER 0, the default town), unless the name or the form's cap for this server refuses it (`personaNameProblem`:
 * `PERSONA_LIST_ROWS` a server; the card package itself has no cap, `PERSONA_NO_MAXIMUM_READING`): then nothing is
 * filed and the sign-in's toast says why (`note`). An unticked sign-in of a new name files nothing. No password is
 * kept: the field's text is the dialog's until the sign-in, and the cookie is the browser's (HttpOnly; never read
 * here). A browser adaptation with no original (OT.R28).
 *
 * **ROLLING-SIGN-IN part C (OT.R288).** Where a load tries no persona of the card, it takes the page's other way in
 * (`deps.last`), once, in quiet: a refusal shows nothing and files nothing. After a kick neither is tried until a sign-in by
 * hand (`../../kickedMark`).
 */
export type LiveSession = Adapters['session'] & Required<Pick<Adapters['session'], 'agreement' | 'limits' | 'words'>> & {
  /** LOBBY-LINK-DIRECT (`../../lobbyLinkDirect`): the load's quick sign-in is answering (the lobby link's auto-START waits on it). */
  quickPending(): boolean;
  dispose(): void;
};

/** OT.R61: what the remember filing reads and writes of the card (`cardProfileEdits`'s). */
export type RememberCard = Pick<ProfileCardEdits, 'personas' | 'setPersonaLogin' | 'rememberNewPersona' | 'refusal'>;

/** ROLLING-SIGN-IN part C: a profile a load may enter by itself, and how; `enter` signs the page's session in and shows nothing. */
export interface LastEntry { name: string; enter: () => Promise<boolean> }

export interface SessionDeps {
  session?: ModernSession;
  policy?: UsagePolicyService;
  /** OT.R61: the card the console files SAVE PASSWORD on; absent or null, "Remember me" is not offered (the overlay). */
  card?: RememberCard | null;
  /** OT.R61: this server's HOST and PORT (the universe read), or null when it does not read. Asked once, when needed. */
  here?: () => Promise<{ host: string; port: number } | null>;
  /**
   * LATER 2057 (b): true when this page's address names a server (`server=`, `../../universeHost` `universeServiceBase`)
   * that a same-tab leave drops -- the way back (`/online`) asks the page's own origin, so the next load's quick sign-in
   * may try another persona or none: `restores` answers false and the Leaderboard row opens a new tab. Absent: false.
   */
  leavesServer?: () => boolean;
  /** ROLLING-SIGN-IN part C: what a load may enter beside the card's personas, asked once a load; null: nothing now. Absent: there is no other way in. */
  last?: () => Promise<LastEntry | null>;
  /** ROLLING-SIGN-IN: Remember me was changed here: what else follows it (a linked sign-in, `../linked` `chosen`) is told. */
  chosen?: () => void;
  /** AGREEMENT-ONCE: where this browser keeps the accounts' acceptances (`AGREEMENT_ACCEPTED_KEY`); the page's own by default. */
  agreements?: Settings;
}

/**
 * AGREEMENT-ONCE (MU.R14 amended, the owner, 2026-10-19, in the merge controller's seat: "Once per device and account"):
 * the USER AGREEMENT is asked at an account's first sign-in on this browser; a later sign-in of the same account on the
 * same server -- the load's quick sign-in included -- accepts it at once and says `AGREEMENT_ACCEPTED_WORDS`, until the
 * text the server answers changes (its digest, `agreementDigest`, is what is kept: never the text, never a password).
 * Kept in this browser only: the server records no acceptance (research 156 §1.4), so a storage that refuses asks again.
 * "Forget this device" forgets it with the cookie, with the privacy receipt and the linked profiles' offer flag
 * (`../../linkedWire` `receiptKey`, LATER 2779), by the name alone where this server's address has not
 * been read (LATER 3050). Where this server's address does not read,
 * nothing is kept and every sign-in asks, as the original's `dlgUsagePolicy` (MU-13a). The game's own
 * front end is not this module's. A browser adaptation (OT.R28).
 */
export const AGREEMENT_ACCEPTED_KEY = 's2u.console.agreement.v1';
export const PRIVACY_SEEN_KEY = 's2u.console.privacy.v1';
/** AGREEMENT-ONCE: the one line a sign-in that skipped the agreement says, after "Signed in as <name>.". */
export const AGREEMENT_ACCEPTED_WORDS = 'User agreement accepted earlier';
/** AGREEMENT-ONCE: the agreement's text as kept -- FNV-1a over its UTF-16 code units, eight hex digits; a change test only. */
export function agreementDigest(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** Fold A: the one line a new record refused says (its reason, in the card checks' words). */
const notRemembered = (why: string): string => `Not remembered on this card: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`;

/**
 * R681 (the owner's R678 (d); PRODUCT track, a browser adaptation): the server's privacy notice is policy type 1 of the
 * same `POST /texts/policy` the agreement reads (type 0; `packages/central/src/serverTexts.ts` serves both).
 * The launcher and classic CONNECT share the notice receipt. Viewing never accepts the agreement.
 */
export const PRIVACY_POLICY_QUERY = { type: 1 } as const;
export const PRIVACY_LINE_WORDS = {
  button: 'Privacy notice',
  back: 'User agreement',
  waiting: 'Retrieving the privacy notice...',
  unavailable: 'The privacy notice could not be read from this server. Try again later.',
} as const;
/**
 * R681's legend words (the same adaptation; the review of c8523cdb99): on the agreement, Triangle reads `open`; over the
 * privacy notice Cross reads `agreement` and Circle `back` -- both return to the agreement, and nothing there is accepted
 * or declined (no Choose, no Decline).
 */
export const PRIVACY_LEGEND_WORDS = { open: 'Privacy', agreement: 'Agreement', back: 'Back' } as const;
/** R681 (the review's finding 3): a privacy text that is empty or only whitespace is no text -- the unavailable line. */
export const privacyTextOrUnavailable = (t: string | null): string =>
  t !== null && t.trim().length > 0 ? t : PRIVACY_LINE_WORDS.unavailable;

/** OT.R61 (b): the Sign out confirm's third answer. */
export const FORGET_DEVICE_WORDS = 'Yes, and forget this device';

type Server = { host: string; port: number };
const receiptKey = (server: Server | null, name: string) => server ? `${server.host}:${server.port}:${name}` : null;
/**
 * The name in a `receiptKey`: all that follows the first `<host>:<port>:`, since a name may hold colons itself
 * (`NAME_DRAWABLE_RANGES`), as no host does but a bracketed IPv6 one. Undefined for a key of another shape.
 */
const receiptName = (key: string): string | undefined => /^(?:\[[^\]]*\]|[^:]*):\d+:([\s\S]*)$/.exec(key)?.[1];
function storedReceipts(settings: Settings, key: string): Record<string, string> {
  try {
    const v: unknown = JSON.parse(settings.get(key) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, string> : {};
  } catch { return {}; }
}

// Both launcher policies need a complete, non-empty response before the player can proceed.
async function readPolicy(policy: UsagePolicyService, query: typeof USAGE_POLICY_QUERY | typeof PRIVACY_POLICY_QUERY): Promise<string | null> {
  try {
    const parts = await policy.policy({ ...query });
    if (parts.some((p, i) => p.status !== 0 || p.endOfText !== (i === parts.length - 1))) return null;
    const text = agreementTextOf(parts);
    return text?.trim() ? text : null;
  } catch { return null; }
}

/** Browser adaptation shared by the launcher and the public ONLINE login. A fetch is not a viewing. */
export async function privacyNotice(name: string, server: Server | null | Promise<Server | null>, policy = pagePolicyService(), settings = pageSettings): Promise<PrivacyNotice | undefined> {
  const retry = () => readPolicy(policy, PRIVACY_POLICY_QUERY);
  const [address, text] = await Promise.all([server, retry()]);
  const key = receiptKey(address, name);
  const seen = () => storedReceipts(settings, PRIVACY_SEEN_KEY);
  if (key && text && seen()[key] === agreementDigest(text)) return;
  return {
    text, retry,
    viewed(this: PrivacyNotice) {
      if (key && this.text) settings.set(PRIVACY_SEEN_KEY, JSON.stringify({ ...seen(), [key]: agreementDigest(this.text) }));
    },
  };
}

export function liveSession(notify: () => void, deps: SessionDeps = {}): LiveSession {
  const s = deps.session ?? pageSession();
  const policy = deps.policy ?? pagePolicyService();
  const card = deps.card ?? null;
  const off = s.onChange(() => { notify(); });
  // The review's F2: a read that answered is kept; a failed one (null, or thrown) is not, and is asked again when needed.
  let hereHeld: { host: string; port: number } | null = null;
  let hereAsking: Promise<{ host: string; port: number } | null> | null = null;
  const here = (): Promise<{ host: string; port: number } | null> => {
    if (hereHeld) return Promise.resolve(hereHeld);
    hereAsking ??= (deps.here ? deps.here() : Promise.resolve(null)).catch(() => null)
      .then((h) => { hereAsking = null; if (h) hereHeld = h; return h; });
    return hereAsking;
  };
  const remembers = (): boolean => card !== null && s.remembers();
  // AGREEMENT-ONCE: the accounts' acceptances, `<host>:<port>:<name>` -> the digest of the text accepted.
  const agreements = deps.agreements ?? pageSettings;
  const receipts = (key: string) => storedReceipts(agreements, key);
  const acceptanceKey = async (name: string) => receiptKey(await here(), name);
  /** The agreement's text as the server answered it (never the waiting line), or null; asked once a page. */
  let textHeld: Promise<string | null> | null = null;
  const policyText = (): Promise<string | null> => {
    textHeld ??= readPolicy(policy, USAGE_POLICY_QUERY);
    return textHeld.then((t) => { if (t === null) textHeld = null; return t; });
  };
  /** The text the player was last shown, the one an Accept accepts; null when it never arrived. */
  let shown: { text: string; account: ReturnType<ModernSession['account']> } | null = null;
  /** Whether `name` accepted this text on this browser: then the agreement is accepted at once. */
  const acceptedEarlier = async (name: string): Promise<boolean> => {
    const k = await acceptanceKey(name);
    if (k === null || !(k in receipts(AGREEMENT_ACCEPTED_KEY))) return false;
    const t = await policyText();
    return t !== null && receipts(AGREEMENT_ACCEPTED_KEY)[k] === agreementDigest(t);
  };
  const keepAcceptance = async (name: string, text: string): Promise<void> => {
    const k = await acceptanceKey(name);
    if (k !== null) agreements.set(AGREEMENT_ACCEPTED_KEY, JSON.stringify({ ...receipts(AGREEMENT_ACCEPTED_KEY), [k]: agreementDigest(text) }));
  };
  const dropAcceptance = async (name: string): Promise<void> => {
    const k = await acceptanceKey(name);
    if (k === null) return;
    for (const key of [AGREEMENT_ACCEPTED_KEY, PRIVACY_SEEN_KEY]) {
      const all = receipts(key);
      if (!(k in all)) continue;
      delete all[k];
      agreements.set(key, JSON.stringify(all));
    }
  };
  /**
   * LATER 3050 (1): what names the account on ANY server, dropped with no address read: the receipts (`receiptKey`, its
   * server any `<host>:<port>`) and, with `saved`, the card's SAVE PASSWORD. Wider than this server's alone, and on the
   * safe side: the worst it costs is an agreement or a password asked for again.
   */
  const dropEverywhere = (name: string, saved: boolean): void => {
    for (const key of [AGREEMENT_ACCEPTED_KEY, PRIVACY_SEEN_KEY]) {
      const all = receipts(key);
      const mine = Object.keys(all).filter((k) => receiptName(k) === name);
      if (mine.length === 0) continue;
      for (const k of mine) delete all[k];
      agreements.set(key, JSON.stringify(all));
    }
    if (!saved || !card?.setPersonaLogin) return;
    for (const p of card.personas()) {
      if (p.NAME === name && (p.SAVEPASSWORD !== 0 || p.PASSWORD.length > 0)) card.setPersonaLogin(keyOf(p), { savePassword: false, password: null });
    }
  };
  // The server can change this independently of the agreement. A fetch is not a viewing.
  const checkPrivacy = (name: string) => privacyNotice(name, here(), policy, agreements);
  let pending: PrivacyNotice | undefined;
  /** After a login: an account that accepted this text earlier is signed in at once (AGREEMENT-ONCE). */
  const passAgreement = async (name: string): Promise<boolean> => {
    if (s.state() !== 'agreement' || !s.accept) return false;
    const account = s.account();
    pending = undefined;
    shown = null;
    const [accepted, notice] = await Promise.all([acceptedEarlier(name), checkPrivacy(name)]);
    if (s.state() !== 'agreement' || s.account() !== account) return false;
    if (notice) {
      const save = notice.viewed.bind(notice);
      pending = notice;
      notice.viewed = () => {
        if (!notice.text || pending !== notice || s.state() !== 'agreement' || s.account() !== account) return;
        pending = undefined;
        save();
        if (accepted) s.accept?.();
      };
      return false;
    }
    if (!accepted) return false;
    s.accept();
    return true;
  };
  /** This server's record of `name` on the card, or undefined. */
  const recordOf = async (name: string) => {
    const h = await here();
    return h ? card?.personas().find((p) => p.HOST === h.host && p.PORT === h.port && p.NAME === name) : undefined;
  };
  /**
   * Files SAVE PASSWORD on `name`'s record through the card's one writer: YES with the typed password (its length kept;
   * `null`, the length the record had), or NO. Written only when it changes the record. A name the card does not hold,
   * filed YES with a typed password (fold A), is a new record. Answers the one line said when a new record is refused,
   * or -- the review's F2 -- when YES cannot be filed because this server's address does not read ('' none).
   */
  const file = async (name: string, save: boolean, password: string | null, owner?: ReturnType<ModernSession['account']>): Promise<string> => {
    if (!card) return '';
    const h = await here();
    if (owner !== undefined && s.account() !== owner) return '';
    if (!h) return save ? notRemembered('This server\'s address could not be read') : '';
    const p = card.personas().find((r) => r.HOST === h.host && r.PORT === h.port && r.NAME === name);
    if (!p) {
      if (!save || password === null || !card.rememberNewPersona) return '';
      const why = personaNameProblem(name, card.personas(), h.host, h.port);
      if (why) return notRemembered(why);
      return card.rememberNewPersona({ name, host: h.host, port: h.port, password }) ? '' : notRemembered(card.refusal?.() || 'the card was not written');
    }
    if (!card.setPersonaLogin) return '';
    const length = save ? (password === null ? p.PASSWORD.length : Math.min(Array.from(password).length, PERSONA_PASSWORD_MAX)) : 0;
    if (p.SAVEPASSWORD === (save ? 1 : 0) && p.PASSWORD.length === length) return '';
    card.setPersonaLogin(keyOf(p), { savePassword: save, password: save ? password : null });
    return '';
  };
  const choose = (on: boolean): void => { if (rememberChoice() !== on) { chooseRemember(on); deps.chosen?.(); } };
  let quickTried = false;
  let quickRunning = false;
  /** LATER 2057 (Codex's FAIL on (d)): the attempt under way, so a back-forward-cache return can wait for it to end. */
  let quickAttempt: Promise<unknown> | null = null;
  /**
   * The one rule of which persona a load's quick sign-in tries at this server `h` (OT.R61 (a)): the card's first record
   * for it with SAVE PASSWORD: YES, where this browser remembers (`remembers`) and the session has the quick service.
   * `quickOnce` tries it; `restores` (LATER 2047's fold, `../state` `pageHold` 'session') asks whether it is the signed-in
   * persona. Undefined: none tried.
   */
  const quickPersona = (h: { host: string; port: number } | null) =>
    h && remembers() && s.quickSignIn ? card?.personas().find((r) => r.HOST === h.host && r.PORT === h.port && r.SAVEPASSWORD === 1) : undefined;
  /** ROLLING-SIGN-IN part C: the load's other way in (`deps.last`), in quiet: null for a refusal too. */
  const lastOnce = async (): Promise<QuickSignIn | null> => {
    const last = await deps.last?.() ?? null;
    if (!last || s.state() !== 'signed-out' || kicked() || !await last.enter()) return null;
    if (await passAgreement(s.account()?.name ?? last.name)) return { ok: true, persona: last.name, accepted: AGREEMENT_ACCEPTED_WORDS };
    return s.state() === 'agreement' ? { ok: true, persona: last.name, next: 'agreement' } : { ok: true, persona: last.name };
  };
  /** The quick sign-in's body (`quick`), once its guard has passed. */
  const quickOnce = async (): Promise<QuickSignIn | null> => {
    const p = remembers() && s.quickSignIn ? quickPersona(await here()) : undefined;
    if (!p || !s.quickSignIn) return lastOnce();
    const r = await s.quickSignIn(p.NAME);
    if (r.ok) {
      if (await passAgreement(s.account()?.name ?? p.NAME)) return { ok: true, persona: p.NAME, accepted: AGREEMENT_ACCEPTED_WORDS };
      return s.state() === 'agreement' ? { ok: true, persona: p.NAME, next: 'agreement' } : { ok: true, persona: p.NAME };
    }
    // OPS-A3: a banned account (-972) is not `gone`: no password asked and nothing filed; its error is the session's ban
    // words (`../../modern/session` MU_BANNED_WORDS_ADAPTATION), as any other refusal's.
    const gone = r.error.status === MEDIUS_STATUS.InvalidPassword;
    // The review's F1: -978 is the cookie gone (step 4: the server cleared it), so the card files NO -- the next load,
    // or another tab, tries no quick sign-in that would only count against the login limit; a ticked sign-in files YES.
    if (gone) await file(p.NAME, false, null);
    // OPS-Q1: the session's own classification of -972 (`../../modern/session` loginError, PLAYER_BANNED_STATUS) marks it.
    return {
      ok: false, persona: p.NAME, askPassword: gone,
      ...(r.error.code === 'banned' ? { banned: true as const } : {}),
      error: gone ? `This browser no longer remembers ${p.NAME}. Enter its password.` : r.error.message,
    };
  };
  return {
    signedIn: () => s.state() === 'signed-in',
    persona: () => s.account()?.name ?? '',
    linked: () => s.account()?.linked,
    async linkedLogin(name, id) {
      if (!s.linkedLogin) return { ok: false, error: 'This sign-in is unavailable.' };
      const r = await s.linkedLogin(name, id);
      if (!r.ok) return { ok: false, error: r.error.message };
      dropKicked();                                                  // the player's own press
      // Linked identities never overwrite a local memory card or its remember token.
      if (await passAgreement(s.account()?.name ?? name)) return { ok: true, accepted: AGREEMENT_ACCEPTED_WORDS };
      return s.state() === 'agreement' ? { ok: true, next: 'agreement' } : { ok: true };
    },
    async signIn(persona, password, remember = false, readOnly = false) {
      const ticked = remember && remembers();
      if (remembers() && !readOnly) choose(remember);         // ROLLING-SIGN-IN: the tick as the player sent it; the other card's screen shows none
      const r = await s.signIn({ name: persona, password, remember: ticked });
      if (!r.ok) return { ok: false, error: r.error.message };
      // LATER 2042 (R551 (d)): the sign-in that set a cleared account's password says so in the toast -- the first line of
      // `@s2u/ui` moderationWords (the classic page's words); the moderation kinds are not shown here.
      const set = r.messages?.find((m) => m.kind === 'password');
      const owner = s.account();
      if (!owner) return { ok: false, error: 'Sign-in cancelled.' };
      const filed = card && !readOnly ? await file(persona, ticked, ticked ? password : null, owner) : '';
      if (s.account() !== owner) return { ok: false, error: 'Sign-in cancelled.' };
      const note = [set ? moderationWords(set, localZoneOffset).split('\n')[0]! : '', filed].filter((t) => t !== '').join(' ');
      const passed = await passAgreement(owner.name);
      const next = s.state() === 'agreement' ? { next: 'agreement' as const } : passed ? { accepted: AGREEMENT_ACCEPTED_WORDS } : {};
      return note ? { ok: true, ...next, note } : { ok: true, ...next };
    },
    async signOut(forget = false) {
      if (forget) dropKicked();
      const name = s.account()?.name ?? null;
      const linked = s.account()?.linked !== undefined;
      const out = s.signOut({ forget });                             // the session ended here and its logout sent, at once
      if (!forget || name === null) { await out; return; }
      // LATER 3118: what this browser holds of the account goes now, not after the server's answer, which may take
      // LOGOUT_TIMEOUT_MS: a tab closed in that wait would keep it, and a card left at YES tries the next load's quick
      // sign-in. LATER 2779: the linked profiles' 'offer linking once' flag names the account too, on no one server.
      const offered = linkedWire()?.receiptKey(name);
      if (offered !== undefined) agreements.remove(offered);
      // LATER 3050 (1): the receipts and the card are kept by this server's address. Where this load has not read it, what
      // names the account goes by the name at once; the drops below still wait for the address, for a receipt that an
      // Accept waiting for it too would write meanwhile.
      if (hereHeld === null) dropEverywhere(name, !linked);
      await Promise.all([out, dropAcceptance(name), !linked && card ? file(name, false, null) : '']);
    },
    remembers,
    rememberChosen: choose,
    rememberChoice: () => rememberChoice(),
    forgets: () => remembers(),
    quickPending: () => quickRunning,
    // LATER 2047's fold: the next load signs the signed-in persona in again only if its quick sign-in tries it. This
    // server's address as last read (`hereHeld`: the load's quick sign-in or a sign-in's filing read it); unread, none.
    restores: () => {
      if (deps.leavesServer?.() === true) return false;           // LATER 2057 (b): the way back drops `server=`
      const p = s.state() === 'signed-in' ? quickPersona(hereHeld) : undefined;
      return p !== undefined && p.NAME === s.account()?.name;
    },
    // LATER 2057 (d): a page restored from the back-forward cache is a new load for the quick sign-in's once (its session
    // closed at `pagehide`); still once per showing, so no retry loop
    // Codex's FAIL: a Back while the load's attempt is still unanswered waits for it to end (the pagehide closed the
    // session, so it cannot sign in), then allows one more -- never skipped, never two at once.
    restored: async () => {
      if (quickAttempt) await quickAttempt.catch(() => undefined);
      quickTried = false;
    },
    async quick(): Promise<QuickSignIn | null> {
      if (quickTried || !((remembers() && s.quickSignIn) || deps.last) || s.state() !== 'signed-out' || kicked()) return null;
      quickTried = true;                                             // once a page: no retry loop (step 4)
      quickRunning = true;                                           // LOBBY-LINK-DIRECT: from the call to its answer
      const attempt = quickOnce();
      quickAttempt = attempt;
      try { return await attempt; } finally { quickRunning = false; if (quickAttempt === attempt) quickAttempt = null; }
    },
    agreement: {
      title: AGREEMENT_TITLE,
      lead: AGREEMENT_CONTENT_CHANGE,
      waiting: USAGE_POLICY_RETRIEVING,
      question: AGREEMENT_DECLINE_QUESTION,
      async text(): Promise<string | null> {
        const account = s.account();
        shown = null;
        const text = await policyText();
        if (!text || !account || account !== s.account() || s.state() !== 'agreement') return null;
        shown = { account, text };
        return text;
      },
      privacy: {
        button: PRIVACY_LINE_WORDS.button,
        back: PRIVACY_LINE_WORDS.back,
        waiting: PRIVACY_LINE_WORDS.waiting,
        legend: PRIVACY_LEGEND_WORDS,
        pending: () => pending,
        check: checkPrivacy,
        unavailable: PRIVACY_LINE_WORDS.unavailable,
        async text(): Promise<string> {
          return privacyTextOrUnavailable(await readPolicy(policy, PRIVACY_POLICY_QUERY));
        },
      },
      accept(displayed): void {
        const account = s.account();
        if (pending || !account || s.state() !== 'agreement' || !shown || shown.account !== account || shown.text !== displayed) return;
        s.accept?.();
        if (s.state() === 'signed-in') void keepAcceptance(account.name, displayed);
      },
    },
    limits: () => ({ name: PERSONA_NAME_MAX, password: PERSONA_PASSWORD_MAX }),
    words: () => ({ signOutTitle: 'Sign out?', signOutLead: LOGOFF_QUESTION, no: LOGOFF_NO, yes: LOGOFF_YES, forget: FORGET_DEVICE_WORDS }),
    dispose(): void { off(); },
  };
}
