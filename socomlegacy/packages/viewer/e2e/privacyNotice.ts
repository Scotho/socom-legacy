import { expect, type Page, type Response } from '@playwright/test';
import type { FrontEndWindowHook } from '../src/frontEnd';
import { PAD_BUTTON, tapPad } from './padStub';

/**
 * The privacy notice, walked as a player walks it: the one walk every spec that logs in by classic CONNECT takes
 * (`throughPrivacyNotice`), and the one every spec that signs in through the launcher's console takes
 * (`launcherSignIn`, below). A test aid of the e2e harness (product track): nothing here changes a page's or a server's
 * behaviour, and nothing is routed, seeded or skipped -- the notice is read, checked and continued on the page itself.
 *
 * **What the page does** (the sign-in pair, merge c56c11079a; commit 4320487142, "hold classic CONNECT credentials for
 * the current privacy notice"; HUMAN_TASKS H546, open, its default "as built"):
 * - Every typed login and every registration CONNECT sends becomes a pending visit (`../src/loginPrivacy.ts`, the
 *   constructor's `service.login` and `service.register`, `ask`); only the visit's `continue()` sends it, and the front
 *   end stands still while one is pending (`../src/frontEnd.ts`: `if (this.loginPrivacy?.pending()) dt = 0`).
 * - The overlay follows the visit (`../src/modern/overlay/index.ts` `followPrivacy`): it opens over the page, reads the
 *   notice -- `POST <base>/texts/policy` with `PRIVACY_POLICY_QUERY` (type 1), the route the USER AGREEMENT reads with
 *   type 0 (`../src/console/adapters/session.ts` `privacyNotice`), answered by the spec's own central
 *   (`../../central/src/serverTexts.ts` `ServerTexts.policy`; an empty data directory serves `SERVER_TEXTS_PLACEHOLDER`'s
 *   privacy text) -- and shows it in the console's agreement box (`../src/console/grammar.ts` `gamePrivacy` ->
 *   `openNotice`; `../src/console/render/overlay.ts` `agreementHtml`): titled `PRIVACY_LINE_WORDS.button`, the text
 *   the server answered, one button, Continue (a failed read offers only Retry, and sends nothing). Cross there is
 *   `noticeAction`: the receipt kept, the login released, the overlay closed.
 * - **A returning profile.** The page remembers a read notice: Continue's `viewed()` (`session.ts` `privacyNotice`)
 *   keeps the text's digest (`agreementDigest`) under `<host>:<port>:<name>` in the page's settings on localStorage
 *   (`PRIVACY_SEEN_KEY`, `s2u.console.privacy.v1`; `../src/pageStore.ts` `pageSettings`). While that digest is the
 *   served text's, `privacyNotice` answers nothing and the overlay releases the login at once, no notice drawn
 *   (`followPrivacy`: `if (!read) { release(visit); return; }`). So a name meets the notice at its first CONNECT on a
 *   browser and a server, and not again until the server's text changes: the register question's YES -- a second hold
 *   of the same name -- normally goes straight through, as does a reloaded page that logs the same name in again.
 * - A presenter that never comes gives CONNECT up after `PRESENTER_TIMEOUT_MS` (15 s, `loginPrivacy.ts`): back to
 *   PLAYER NAME or LOGIN with a toast, no login sent.
 *
 * **The walk** never guesses which of the two a visit is. After the player's own presses (`press`: NO to the card's
 * save, the register question's YES, CONNECT and its card prompts) it waits for either the notice or the screen the
 * request leads to (`next`), and says which came and why:
 * - **the notice**: it is the notice -- its title the page's own word for it, its text the very text the central
 *   answered the page's own read with (the reply read off the wire, turned into text by the page's own
 *   `agreementTextOf`), its button Continue, and the page holding this name's login for it (`pending()`) -- then
 *   Continue is pressed as the menus are, by Cross on the keyboard (Enter: the overlay frame's development keymap,
 *   `../src/console/input.ts` `KEYMAP`, attached by `../src/modern/overlay/index.ts` on a development build, as the
 *   dev server serves the page), and the walk goes on to `next` (a second notice on the way is walked the same way);
 * - **`next` with no notice**: only if the page has read the notice (a type-1 read since `press`) and holds exactly
 *   that text's receipt under the key it uses for this visit (`receiptKey` below) -- the one reason the page skips it.
 * Anything else fails there, with a message that says so: the notice never came and `next` was not reached; CONNECT
 * given up (back on PLAYER NAME or LOGIN); a notice that offers only Retry; `next` reached with no notice and no
 * receipt; a Continue that does not continue.
 *
 * **The launcher's sign-in** (the same merge, commit 532be742d2, "show unseen privacy notices before launcher
 * sign-in"): the console's sign-in (`../src/console/adapters/session.ts` `liveSession` `signIn`, the remembered quick
 * sign-in `quickOnce`) passes `passAgreement`, which reads the notice for the account (`checkPrivacy` ->
 * `privacyNotice(name, here())`) and, with no receipt of the served text, keeps it `pending` before the sign-in
 * answers; `../src/console/grammar.ts` `openAgreement` then opens the notice instead of the USER AGREEMENT, drawn with
 * no Accept or Decline (`../src/console/render/overlay.ts` `agreementHtml`), and its Continue (`noticeAction`) keeps
 * the receipt and turns the box to the agreement -- or, for an account that accepted this agreement earlier on this
 * browser (AGREEMENT-ONCE), signs it in at once. With the receipt held, the agreement (or the signed-in page) comes with
 * no notice. The launcher keys its receipt on `here()`, the universe the page reads (`../src/console/adapters/index.ts`
 * `accountHost`: `readUniverseHost` over the universe service at the page's own address, when the build's multiplayer
 * is on; else none, and no receipt is kept), and the account's name (`launcherKey`). `launcherSignIn` waits after the
 * player's SIGN IN for the notice, the agreement or the signed-in page, and says which came and why, as the CONNECT walk
 * does; it continues the notice by the pointer -- a click on Continue, as these specs press the agreement's Accept --
 * and then Accepts the agreement as before.
 *
 * The page's own words, key and digest are read through the page's own modules, by the addresses the dev server
 * serves them under (as `./modernOverlay` `discRead` reads `launcherState`): a read-only test instrument, a string
 * expression so the dynamic import reaches the page as written. Nothing here is imported from `src/` at run time
 * (`../test/e2eImportGraph.test.ts`, `../test/e2eStylesheetImports.test.ts`).
 */

type Hooked = Window & { __frontEnd?: FrontEndWindowHook };

/** What the walk reads of the front end between presses: the dialog, a popup up, the shell settled (`./frontEndWalk` `seen`'s). */
export interface ConnectSeen { dialog: string; popup: boolean; ready: boolean }

/** The screen the held request leads to: how a failure names it, and how it is known. */
export interface NextScreen { what: string; want: (s: ConnectSeen) => boolean }

/** After NO to the card's save: the login answered AccountNotFound, the original's register question on `dlgNetConnect`. */
export const REGISTER_QUESTION: NextScreen = {
  what: 'dlgNetConnect: the name not found, register it?', want: (s) => s.dialog === 'dlgNetConnect.rdr' && s.popup,
};
/** After the register question's YES: the registration answered, the USER AGREEMENT up. */
export const USER_AGREEMENT: NextScreen = { what: 'dlgUsagePolicy: the USER AGREEMENT', want: (s) => s.dialog === 'dlgUsagePolicy.rdr' };

/**
 * What the walk saw: how many notices it continued (0: the page held this name's receipt, and why it skipped), the text
 * served, and the receipt's key as the page keys it (null: the page had no address to key one on).
 */
export interface PrivacyWalk { notices: number; text: string; key: string | null }

/** Where CONNECT goes when the hold gives up (`../src/loginPrivacy.ts` `cancel`: PLAYER NAME, or LOGIN when the reconnect fails). */
const GIVEN_UP = ['dlgNetPlayerName.rdr', 'dlgNetLogin.rdr'];
/** The overlay's frame (`../src/modern/overlay/index.ts`: made at the first open, hidden and inert after a close). */
const FRAME = 'iframe.mu-overlay-frame';
/** The notice's one button (`../src/console/render/overlay.ts` `agreementHtml`; its word, `../src/console/grammar.ts` `openNotice`). */
const CONTINUE = 'Continue';
/** How long one Cross may take to close the notice before it is pressed again (a press the frame did not take). */
const CONTINUE_TAKEN_MS = 6_000;
/** More notices than this in one walk is a loop, not a player's walk (one press sends one request: one notice, at most a retry). */
const MAX_NOTICES = 2;

const connectSeen = (p: Page): Promise<ConnectSeen | null> => p.evaluate(() => {
  const h = (window as Hooked).__frontEnd;
  if (!h) return null;
  const sh = h.session.machine.shell();
  let popup = false;
  try { popup = sh ? sh.popups.shown(sh.screen) : false; } catch { popup = false; }
  return { dialog: sh?.currentName ?? '', popup, ready: !!sh && sh.switchState === -1 && sh.inputTimer <= 0 };
});

/** The console's agreement box in the overlay's frame as drawn (null: no frame, or no box in it). */
interface NoticeSeen { open: boolean; phase: string | null; title: string | null; button: string | null; enabled: boolean; text: string | null; focus: string }
const noticeSeen = (p: Page): Promise<NoticeSeen | null> => p.evaluate((sel) => {
  const f = document.querySelector<HTMLIFrameElement>(sel);
  const d = f?.contentDocument;
  const box = d?.querySelector('#overlay [data-key="agreement"]');
  if (!f || !d || !box) return null;
  const button = box.querySelector<HTMLButtonElement>('[data-act="ag-privacy"]');
  const a = d.activeElement;
  return {
    open: !f.hidden, phase: d.documentElement.dataset['overlayPhase'] ?? null,
    title: box.querySelector('.cx-dialog__title')?.textContent?.trim() ?? null,
    button: button?.textContent?.trim() ?? null, enabled: !!button && !button.disabled,
    text: box.querySelector('[data-agreement-text]')?.textContent ?? null,
    focus: a ? `${a.tagName.toLowerCase()}${a.getAttribute('data-act') ? `[data-act="${a.getAttribute('data-act')}"]` : ''}${typeof a.className === 'string' && a.className.trim() ? `.${a.className.trim().split(/\s+/).join('.')}` : ''}` : 'none',
  };
}, FRAME);

/** The page's own words for the notice and where it keeps its receipts (`../src/console/adapters/session.ts`). */
interface PageWords { button: string; waiting: string; unavailable: string; type: number; key: string }
const pageWords = (p: Page): Promise<PageWords> => p.evaluate(`import('/src/console/adapters/session.ts').then((s) => ({
  button: s.PRIVACY_LINE_WORDS.button, waiting: s.PRIVACY_LINE_WORDS.waiting, unavailable: s.PRIVACY_LINE_WORDS.unavailable,
  type: s.PRIVACY_POLICY_QUERY.type, key: s.PRIVACY_SEEN_KEY,
}))`) as Promise<PageWords>;

/** The page's own receipts of the notice: `PRIVACY_SEEN_KEY` through its own `pageSettings` (key -> the text's digest). */
const pageReceipts = (p: Page): Promise<Record<string, string>> => p.evaluate(`Promise.all([
  import('/src/console/adapters/session.ts'), import('/src/pageStore.ts'),
]).then(([s, store]) => {
  try { const v = JSON.parse(store.pageSettings.get(s.PRIVACY_SEEN_KEY) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
})`) as Promise<Record<string, string>>;

/** A served reply as the page makes it, by its own code: the text (`agreementTextOf`) and its digest (`agreementDigest`). */
interface Served { text: string | null; digest: string | null }
const pageServed = (p: Page, chunks: unknown): Promise<Served> => p.evaluate(`Promise.all([
  import('/src/console/adapters/session.ts'), import('/src/modern/agreement/agreement.ts'),
]).then(([s, a]) => {
  const chunks = ${JSON.stringify(chunks)};
  const text = Array.isArray(chunks) ? a.agreementTextOf(chunks) : null;
  return { text, digest: text ? s.agreementDigest(text) : null };
})`) as Promise<Served>;

/**
 * A receipt's key as the page writes it: `<host>:<port>:<name>`, none without an address (`../src/console/adapters/session.ts`
 * `receiptKey`, not exported, :116 at d43ad8a64b).
 */
const receiptKey = (server: { host: string; port: number } | null, name: string): string | null => server ? `${server.host}:${server.port}:${name}` : null;

/**
 * Where CONNECT keys its receipt, read off the page: the visit's own `server` and `name` while one is held
 * (`../src/loginPrivacy.ts` `ask`: `this.lobby.connectedTo()` and the query's name; the overlay hands both to
 * `privacyNotice`, `../src/modern/overlay/index.ts` `followPrivacy`), else the lobby's address now (`connectedTo()`) and
 * the persona form's PLAYERNAMEVAR -- the name `LobbyLogin` and `LobbyRegister` hand the lobby (`@s2u/ui`
 * `connectCommands.ts` `credentials`). `pending()` is the overlay's own per-frame read (it cancels only a visit that is
 * no longer valid, as the overlay's next frame would).
 */
interface ConnectKey { held: { name: string; server: { host: string; port: number } | null } | null; server: { host: string; port: number } | null; name: string | null }
const connectKey = (p: Page, visit: boolean): Promise<ConnectKey> => p.evaluate((visit) => {
  const s = (window as Hooked).__frontEnd?.session;
  const v = s?.uiVars.find('PLAYERNAMEVAR')?.value;
  const held = visit ? s?.loginPrivacy?.pending() ?? null : null;
  return {
    held: held ? { name: held.name, server: held.server } : null,
    server: s?.lobby?.connectedTo() ?? null, name: v?.type === 'string' ? v.value : null,
  };
}, visit);

const plain = (t: string | null): string => (t ?? '').replace(/\s+/g, ' ').trim();

/**
 * A walk that met no notice: the page skips it for one reason only -- this browser held the served text's receipt under
 * the exact key the page uses (`key`) -- and it must have held it BEFORE the press (`armed`, the receipts when the watch
 * was armed). A receipt there only now was written during the walk: a notice continued without being seen.
 */
function heldBeforeThePress(what: string, key: string | null, digest: string, armed: Readonly<Record<string, string>>, now: Record<string, string>, storeKey: string): void {
  expect(key, `${what} came with no privacy notice, but the page had no address to key a receipt on: it cannot have skipped the notice for one`).not.toBeNull();
  if (armed[key!] !== digest && now[key!] === digest) {
    throw new Error(`${what}: the privacy notice was continued without being seen -- no notice was drawn to the walk, yet the receipt under ${key} was written during it (none held before the press: ${JSON.stringify(armed)})`);
  }
  expect(armed[key!] ?? null,
    `${what} came with no privacy notice: the page skips it only when this browser holds the served text's receipt under ${key} (${storeKey}, ../src/console/adapters/session.ts privacyNotice), held before the press; the receipts then: ${JSON.stringify(armed)}, now: ${JSON.stringify(now)}`)
    .toBe(digest);
}

/** The page's type-1 policy reads seen on the wire since the walk began: each reply's chunks, or its HTTP status. */
type Read = { chunks: unknown } | { http: number };

/**
 * The page's privacy reads on the wire -- `POST /texts/policy` with the page's own `PRIVACY_POLICY_QUERY` type -- from
 * the moment this is armed until `stop()`: the reply the central actually sent the page, never a read of the test's own.
 * Armed before the player's press (or, for a sign-in a reload starts, before the reload); it keeps the page's receipts
 * as they stood then (`armed`), so a walk with no notice can require that its receipt was held BEFORE the press -- a
 * receipt written during the walk is a notice continued without being seen (the review of d4e21ac22c, finding 2).
 */
export interface PrivacyReads {
  /** The page's receipts when this was armed (key -> the text's digest). */
  readonly armed: Readonly<Record<string, string>>;
  /** How many reads were seen. */
  count(): number;
  /** The last read's reply as the page makes it; fails, naming `what`, when the page made none or it was not answered. */
  served(what: string): Promise<{ text: string; digest: string }>;
  stop(): void;
}
export async function watchPrivacyReads(p: Page): Promise<PrivacyReads> {
  const { type } = await pageWords(p);
  const armed = await pageReceipts(p);
  const reads: Promise<Read>[] = [];
  const onResponse = (r: Response): void => {
    const q = r.request();
    if (q.method() !== 'POST' || !new URL(r.url()).pathname.endsWith('/texts/policy')) return;
    let asked: unknown;
    try { asked = (q.postDataJSON() as { type?: unknown } | null)?.type; } catch { return; }
    if (asked !== type) return;
    reads.push(r.ok() ? r.json().then((b: { chunks?: unknown } | null) => ({ chunks: b?.chunks ?? null }), () => ({ http: r.status() })) : Promise.resolve({ http: r.status() }));
  };
  p.on('response', onResponse);
  return {
    armed,
    count: () => reads.length,
    served: async (what) => {
      const last = reads.length ? await reads[reads.length - 1]! : null;
      if (!last) throw new Error(`${what}: the page made no privacy read (POST /texts/policy, type ${type}) since the walk began: the notice was never asked for (the request was not held for it)`);
      if ('http' in last) throw new Error(`${what}: the page's privacy read (POST /texts/policy, type ${type}) was answered HTTP ${last.http}: the notice can only offer Retry, and nothing is sent`);
      const s = await pageServed(p, last.chunks);
      if (!s.text || !s.digest) throw new Error(`${what}: the central's privacy reply holds no text (${JSON.stringify(last.chunks)})`);
      return { text: s.text, digest: s.digest };
    },
    stop: () => { p.off('response', onResponse); },
  };
}

/**
 * The player's `press` (the presses that send CONNECT's held request), then the privacy notice walked as a player does,
 * up to `next` (the header): the notice checked against the page's own words and the central's own text and continued
 * by Cross, or -- with no notice -- the receipt of the served text found under the exact key the page uses, the reason
 * it was skipped. `name` is the player name typed. Fails where it stops, saying why. `ms` bounds the whole walk, a
 * continued notice included (90 s: `dlgNetConnect`'s own watchdog, `monitor_timeout`'s WAIT 90, as the walks'
 * register-question wait).
 */
export async function throughPrivacyNotice(p: Page, name: string, press: () => Promise<void>, next: NextScreen, ms = 90_000): Promise<PrivacyWalk> {
  const words = await pageWords(p);
  const reads = await watchPrivacyReads(p);
  const served = (): Promise<{ text: string; digest: string }> => reads.served(next.what);
  try {
    await press();
    const end = Date.now() + ms;
    let notices = 0, sawConnect = false, key: string | null = null;
    let last: ConnectSeen | null = null, notice: NoticeSeen | null = null;
    // The address and the name the page keys a receipt on, the latest read of each (the lobby's, the form's).
    let server: ConnectKey['server'] = null, typed: string | null = null;
    const sample = async (): Promise<void> => {
      const k = await connectKey(p, false).catch(() => null);
      if (k?.server) server = k.server;
      if (k?.name) typed = k.name;
    };
    await sample();
    for (;;) {
      try { last = await connectSeen(p); } catch { last = null; }
      if (last && next.want(last)) break;
      // LATER finding 4 (Task K's read): the bound holds every turn, a continued notice's included.
      if (Date.now() > end) {
        throw new Error(`the privacy notice did not come after CONNECT, and ${next.what} was not reached either, in ${ms / 1000} s: privacy reads seen ${reads.count()}; notices continued ${notices}; the overlay: ${JSON.stringify(notice)}; last seen ${JSON.stringify(last)}`);
      }
      await sample();
      if (last?.dialog === 'dlgNetConnect.rdr') sawConnect = true;
      else if (sawConnect && last && GIVEN_UP.includes(last.dialog)) {
        throw new Error(`${next.what}: CONNECT was given up before the privacy notice was continued -- back on ${last.dialog} (../src/loginPrivacy.ts: no notice presented within PRESENTER_TIMEOUT_MS, or the visit cancelled); notices continued: ${notices}; the overlay: ${JSON.stringify(notice)}`);
      }
      try { notice = await noticeSeen(p); } catch { notice = null; }
      if (notice?.open && notice.title === words.button && notice.enabled) {
        if (plain(notice.text) === plain(words.unavailable)) {
          throw new Error(`${next.what}: the privacy notice came, but its text could not be read from the server -- only ${notice.button ?? 'Retry'} is offered (../src/console/grammar.ts openNotice), so no login is sent`);
        }
        if (++notices > MAX_NOTICES) throw new Error(`${next.what}: the privacy notice came ${notices} times in one walk -- a loop, not a player's walk (each was read and continued)`);
        key = await continueNotice(p, name, words, await served(), next);
      } else await p.waitForTimeout(250);
    }
    const s = await served();
    if (notices === 0) {
      // No notice: the page skips it for one reason only -- this browser holds the served text's receipt under the key
      // the page uses for this visit (LATER finding 3: the exact key, never the name alone).
      key = typed ? receiptKey(server, typed) : null;
      heldBeforeThePress(`${next.what} (the lobby's connectedTo() ${JSON.stringify(server)}, PLAYERNAMEVAR ${JSON.stringify(typed)})`, key, s.digest, reads.armed, await pageReceipts(p), words.key);
    }
    console.log(`PRIVACY ${name}: ${next.what} reached ${notices ? `after ${notices} notice(s) read and continued` : 'with no notice'}; the receipt ${key ?? '(none: no address)'} holds the served text's digest ${s.digest}`);
    return { notices, text: s.text, key };
  } finally {
    reads.stop();
  }
}

/**
 * The notice up: checked to be the notice -- the page's title for it, the central's text, Continue, this name's login
 * held -- and shown for the one reason the page shows it (no receipt of this text under the visit's key); then Cross
 * (Enter) until it closes, at most three presses, each only while it still shows Continue; then the receipt kept under
 * exactly that key. Answers the key (null: the visit had no address, and the page keeps no receipt).
 */
async function continueNotice(p: Page, name: string, words: PageWords, served: { text: string; digest: string }, next: NextScreen): Promise<string | null> {
  const inner = p.frameLocator(FRAME);
  const box = inner.locator('#overlay [data-key="agreement"]');
  await expect(box.locator('.cx-dialog__title'), 'the privacy notice: its title, the page\'s own word (session.ts PRIVACY_LINE_WORDS.button)').toHaveText(words.button);
  const shown = await box.locator('[data-agreement-text]').textContent();
  expect(plain(shown), 'the privacy notice shows the text the central answered the page\'s own read with (POST /texts/policy, the privacy type)').toBe(plain(served.text));
  await expect(box.locator('[data-act="ag-privacy"]'), 'the notice\'s one button (console/grammar.ts openNotice)').toHaveText(CONTINUE);
  const { held } = await connectKey(p, true);
  expect(held?.name.toLowerCase() ?? null, `the login the page holds for the notice (loginPrivacy.ts pending()): ${name}'s`).toBe(name.toLowerCase());
  const key = receiptKey(held!.server, held!.name);
  const before = await pageReceipts(p);
  expect(key === null || before[key] !== served.digest, `the notice is shown, yet this browser holds its receipt under ${key} (session.ts privacyNotice skips it then)`).toBe(true);
  await expect(inner.locator(':root[data-overlay-phase="open"]'), 'the overlay\'s open completed: the console takes its input').toHaveCount(1);
  let seen: NoticeSeen | null = null;
  for (let i = 0; i < 3; i++) {
    await p.keyboard.press('Enter');                                   // Cross (the overlay frame's keymap, as the menus' keys)
    await p.waitForTimeout(350);
    const end = Date.now() + CONTINUE_TAKEN_MS;
    for (;;) {
      seen = await noticeSeen(p).catch(() => null);
      if (!(seen?.open && seen.title === words.button && seen.enabled && seen.button === CONTINUE)) {
        // Continue's `viewed()` keeps the receipt at once (console/grammar.ts noticeAction), under the visit's own key.
        if (key !== null) expect((await pageReceipts(p))[key] ?? null, `the receipt Continue keeps, under the visit's key ${key}`).toBe(served.digest);
        return key;
      }
      if (Date.now() > end) break;
      await p.waitForTimeout(250);
    }
  }
  throw new Error(`${next.what}: Cross (Enter) did not continue the privacy notice in three presses; the notice still up, the frame's focus on ${seen?.focus ?? '?'}`);
}

// ---- the launcher's sign-in ----

/** Where the launcher is drawn: the console page itself (`/console`), or the console in the overlay's frame over a game page. */
export type LauncherAt = 'page' | 'overlay';

/** The launcher's dialogs as drawn, in its document (the page's, or the overlay frame's). */
interface LauncherSeen {
  dialogs: number; title: string | null; button: string | null; enabled: boolean; text: string | null; accept: boolean;
  error: string | null; player: string | null;
}
const launcherSeen = (p: Page, at: LauncherAt): Promise<LauncherSeen | null> => p.evaluate((frame) => {
  const d = frame ? document.querySelector<HTMLIFrameElement>(frame)?.contentDocument : document;
  if (!d) return null;
  const box = d.querySelector('#overlay [data-key="agreement"]');
  const button = box?.querySelector<HTMLButtonElement>('[data-act="ag-privacy"]') ?? null;
  return {
    dialogs: d.querySelectorAll('#overlay .cx-dialog').length,
    title: box?.querySelector('.cx-dialog__title')?.textContent?.trim() ?? null,
    button: button?.textContent?.trim() ?? null, enabled: !!button && !button.disabled,
    text: box?.querySelector('[data-agreement-text]')?.textContent ?? null,
    accept: !!box?.querySelector('[data-act="agree"][data-i="0"]'),
    error: d.querySelector('#overlay .cx-field__error')?.textContent?.trim() || null,
    player: d.querySelector('#header .cx-player__name')?.textContent?.trim() ?? null,
  };
}, at === 'overlay' ? FRAME : null);

/**
 * The launcher's receipt key, as its session keys it: `receiptKey(here(), name)` with `here()` the universe the page reads
 * -- `../src/console/adapters/index.ts` `accountHost`: `readUniverseHost` (`../src/console/universe.ts`: the first open
 * entry's DNS and port) over `fetchUniverseService(universeServiceBase(location.search, location))` when
 * `buildMultiplayerEnabled()`, else none -- read here by the page's own modules over the same address (the overlay's
 * console reads the game page's: `overlayAdapters`' `accountHost(pageWin)`, this page too), and the account's name as
 * the server keeps it: the name the spec created the account with (`passAgreement(owner.name)`).
 */
const launcherKey = async (p: Page, name: string, what: string): Promise<string | null> => {
  const read = await p.evaluate(`Promise.all([
    import('/src/multiplayer.ts'), import('/src/console/universe.ts'), import('/src/universeHost.ts'),
  ]).then(async ([m, u, h]) => {
    if (!m.buildMultiplayerEnabled()) return { multiplayer: false, here: null };
    // The page's own bound on this read (../src/console/adapters/index.ts accountHost: AbortSignal.timeout(10_000)).
    const service = h.fetchUniverseService(h.universeServiceBase(location.search, location), (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10_000) }));
    try { return { multiplayer: true, here: await u.readUniverseHost(service) }; } catch (e) { return { multiplayer: true, here: null, error: String(e) }; }
  })`) as { multiplayer: boolean; here: { host: string; port: number } | null; error?: string };
  // LATER 4 (the review of d4e21ac22c): with multiplayer on, the launcher keys every receipt; a key the test cannot read
  // is the test's failure, said, never a check skipped. With it off the page keeps no receipt, and none is asked for.
  if (read.multiplayer && !read.here) throw new Error(`${what}: the launcher's receipt key could not be read -- the universe the page reads answered none (${read.error ?? 'no open universe'})`);
  return receiptKey(read.here, name);
};

export interface LauncherOptions {
  /** Accept the USER AGREEMENT once it is drawn (as before); false: stop there, drawn, for a spec that checks it first. */
  accept?: boolean;
  /** Reads armed earlier (`watchPrivacyReads`), for a sign-in a reload starts (the remembered quick sign-in). */
  reads?: PrivacyReads;
  /** The bound on the whole walk, a continued notice included; 60 s by default (the specs' 30 s agreement wait, doubled). */
  ms?: number;
  /**
   * The device that presses Continue: the pointer (a click, as these specs press Accept) by default; `pad` for a sign-in
   * the pad drives -- Cross on the pad stub (`./padStub` `tapPad`; `../src/console/grammar.ts`: Cross over the notice is
   * `noticeAction`), so the page stays in the pad's mode (the review of d4e21ac22c, LATER 3).
   */
  continueBy?: 'pointer' | 'pad';
}

/** What the walk saw: notices continued, the text served, the receipt's key (null: none kept), where it ended. */
export interface LauncherWalk { notices: number; text: string; key: string | null; ended: 'agreement' | 'signed-in' }

/**
 * The launcher's sign-in, walked as a player does: the player's `submit` (SIGN IN, or nothing when a reload's quick
 * sign-in is under way), then the privacy notice or the USER AGREEMENT or the signed-in page, whichever the page draws,
 * and which one came said and checked (the header): the notice -- the page's own title for it, the very text the
 * central answered the page's own read with, Continue, shown because no receipt of that text is held under the
 * launcher's key -- continued by a click on Continue, its receipt then kept under that key; with no notice, the receipt
 * held under that key; then Accept, as before (unless `accept` is false). `name` is the account's name. Fails where it
 * stops, saying why: a refusal on the sign-in dialog, a notice that offers only Retry, no notice and no receipt, a
 * Continue that does not continue, or none of the three within `ms`.
 */
export async function launcherSignIn(p: Page, at: LauncherAt, name: string, submit: () => Promise<void>, opts: LauncherOptions = {}): Promise<LauncherWalk> {
  const words = await pageWords(p);
  const scope = at === 'overlay' ? p.frameLocator(FRAME) : p;
  const reads = opts.reads ?? await watchPrivacyReads(p);
  const ms = opts.ms ?? 60_000;
  const what = `${name}'s launcher sign-in`;
  try {
    // A refusal already drawn before this press (a wrong password tried first) is not this press's.
    const before = await launcherSeen(p, at).catch(() => null);
    await submit();
    const end = Date.now() + ms;
    let notices = 0, key: string | null = null, seen: LauncherSeen | null = null;
    for (;;) {
      seen = await launcherSeen(p, at).catch(() => null);
      if (seen?.error && seen.error !== before?.error) throw new Error(`${what}: refused on the sign-in dialog -- ${seen.error}`);
      const signedIn = !!seen && seen.dialogs === 0 && seen.player === name;
      if (seen && (seen.accept || signedIn)) {
        const served = await reads.served(what);
        if (notices === 0) {
          // No notice: the launcher skips it for one reason only -- the served text's receipt under its key.
          key = await launcherKey(p, name, what);
          heldBeforeThePress(`${what}: ${signedIn ? 'signed in' : 'the USER AGREEMENT'} (passAgreement -> privacyNotice)`, key, served.digest, reads.armed, await pageReceipts(p), words.key);
        }
        let ended: LauncherWalk['ended'] = signedIn ? 'signed-in' : 'agreement';
        if (!signedIn && opts.accept !== false) {
          await scope.locator('#overlay [data-act="agree"][data-i="0"]').click();       // ACCEPT, as before
          await expect(scope.locator('#overlay .cx-dialog'), `${what}: the USER AGREEMENT accepted, the dialog closed`).toHaveCount(0);
          await expect(scope.locator('#header .cx-player__name'), `${what}: signed in under the account's name`).toHaveText(name);
          ended = 'signed-in';
        }
        console.log(`PRIVACY ${what}: ${notices ? `${notices} notice(s) read and continued` : 'no notice'}; the receipt ${key ?? '(none: no address)'} holds the served text's digest ${served.digest}; ended ${ended}`);
        return { notices, text: served.text, key, ended };
      }
      if (Date.now() > end) {
        throw new Error(`${what}: the privacy notice was not drawn after SIGN IN -- nor the USER AGREEMENT, nor the signed-in page -- in ${ms / 1000} s: privacy reads seen ${reads.count()}; last seen ${JSON.stringify(seen)}`);
      }
      const notice = !!seen && seen.title === words.button && seen.enabled && !seen.accept;
      if (notice && plain(seen!.text) === plain(words.unavailable)) {
        throw new Error(`${what}: the privacy notice came, but its text could not be read from the server -- only ${seen!.button ?? 'Retry'} is offered (../src/console/grammar.ts openNotice), so the sign-in cannot go on`);
      }
      if (notice && seen!.button === CONTINUE) {
        if (++notices > MAX_NOTICES) throw new Error(`${what}: the privacy notice came ${notices} times in one sign-in -- a loop, not a player's walk`);
        key = await continueLauncherNotice(p, at, name, words, await reads.served(what), what, opts.continueBy ?? 'pointer');
      } else await p.waitForTimeout(250);
    }
  } finally {
    if (!opts.reads) reads.stop();
  }
}

/**
 * The launcher's notice up: checked to be the notice (the page's title for it, the central's text, Continue) and shown
 * for the one reason the launcher shows it (no receipt of this text under its key); Continue clicked, the notice gone;
 * the receipt then kept under exactly that key. Answers the key (null: no address, and no receipt is kept).
 */
async function continueLauncherNotice(p: Page, at: LauncherAt, name: string, words: PageWords, served: { text: string; digest: string }, what: string, by: 'pointer' | 'pad'): Promise<string | null> {
  const scope = at === 'overlay' ? p.frameLocator(FRAME) : p;
  const box = scope.locator('#overlay [data-key="agreement"]');
  await expect(box.locator('.cx-dialog__title'), `${what}: the privacy notice, its title the page's own word (session.ts PRIVACY_LINE_WORDS.button)`).toHaveText(words.button);
  const shown = await box.locator('[data-agreement-text]').textContent();
  expect(plain(shown), `${what}: the notice shows the text the central answered the page's own read with (POST /texts/policy, the privacy type)`).toBe(plain(served.text));
  const button = box.locator('[data-act="ag-privacy"]');
  await expect(button, `${what}: the notice's one button (console/grammar.ts openNotice)`).toHaveText(CONTINUE);
  const key = await launcherKey(p, name, what);
  const before = await pageReceipts(p);
  expect(key === null || before[key] !== served.digest, `${what}: the notice is shown, yet this browser holds its receipt under ${key} (session.ts passAgreement skips it then)`).toBe(true);
  if (by === 'pad') await tapPad(p, PAD_BUTTON.CROSS);                // Continue, by the pad's Cross, where the pad drives
  else await button.click();                                           // Continue, by the pointer, as these specs press Accept
  await expect.poll(async () => {
    const s = await launcherSeen(p, at).catch(() => null);
    return !!s && s.title === words.button && s.button === CONTINUE;
  }, { timeout: CONTINUE_TAKEN_MS, message: `${what}: Continue clicked, the privacy notice still up` }).toBe(false);
  // Continue's `viewed()` (session.ts passAgreement's wrapper) keeps the receipt at once, under the launcher's key.
  if (key !== null) expect((await pageReceipts(p))[key] ?? null, `${what}: the receipt Continue keeps, under the launcher's key ${key}`).toBe(served.digest);
  return key;
}

/** The sign-in form's submit words (`../src/console/render/signIn.ts` `action`): Add new's name step, then the password's. */
export type SignInStep = 'Next' | 'Sign in';

/**
 * The launcher sign-in's submit, pressed as a pointer or keyboard player presses it: the form's own
 * `.cx-signin__submit` (`../src/console/render/signIn.ts`), drawn on every device (`../src/console/signIn.css` never hides
 * it), its words asserted first -- `Next` on Add new's name step, `Sign in` on the password's -- then clicked. The form's
 * submit runs `siSubmit` (`../src/console/input.ts`, the `submit` listener), and Next hands the password field the focus
 * there. The on-screen keyboard's Done is the pad's control: since ac05617ae7 `signIn.css` hides the sign-in's keyboard
 * on every device unless the last input was a pad (`:root[data-console]:not([data-input="pad"]):not([data-osk-hold])`),
 * and a pointer press turns the input to the pointer (`input.ts`, the `pointerdown` listener) -- so a sign-in the pad
 * drives keeps the pad's own control (R2), and nothing here shows, forces or clicks the hidden keyboard.
 */
export async function pressSignInSubmit(p: Page, at: LauncherAt, step: SignInStep): Promise<void> {
  const scope = at === 'overlay' ? p.frameLocator(FRAME) : p;
  const form = scope.locator('#overlay [data-key="signin"]');
  const submit = form.locator('.cx-signin__submit');
  await expect(submit, `the sign-in form's submit reads ${step} (console/render/signIn.ts)`).toHaveText(step);
  await submit.click();
  if (step === 'Next') await expect(form.locator('#cx-password'), 'Next hands the password field the focus (console/input.ts, the form\'s submit)').toBeFocused();
}
