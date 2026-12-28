// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localZoneOffset, moderationWords, type ModerationMessage } from '@s2u/ui';
import { operatorToast, type OperatorToast } from '../src/operatorToast';
import { createPrototypeLobbySession } from '../src/xboxPrototype/lobbySession';
import { liteModMessages, liteModQueue } from '../src/xboxPrototype/modMessages';
import { modMessageSay } from '../src/modMessages';

/**
 * XBOX-PERF, the Lite page's moderation messages (product track, a browser adaptation -- no original; guarded: bans and
 * moderation). Central tells a sign-in's moderation messages once, in `/account/login`'s `messages`, and marks them told as
 * it answers (central `accounts.ts` `loginMessages`, `moderation.ts` `takeLoginIn`). The main page shows each in its one
 * toast (`connectHost` `modMessages` -> `frontEnd` `modTold` -> `operatorToast`, via `modMessageSay`), one at a time,
 * oldest first, closed by its OK button, and sends central nothing back for it. The Lite page must do the same.
 * A fake central (the `fetch` stand-in `xboxLobbySession.test.ts` uses), a jsdom document and a fake pad; no browser run.
 */

const BASE = 'https://experiment.example';
const PASS = '<test-pass>', SESSION = 'invented-session-ticket';
const AT = Date.UTC(2026, 11, 1, 12, 0), UNTIL = Date.UTC(2026, 11, 8, 12, 0);
const warn = { id: 7, kind: 'warn', at: AT, until: null, reason: 'spam in the lobby chat' };
const mute = { id: 8, kind: 'mute', at: AT, until: UNTIL };

interface Call { path: string; body: Record<string, unknown> }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fakePad = () => ({ onCross: (_f: () => void) => () => {} });
const panel = (): HTMLElement | null => document.querySelector('[data-operator-say]');
const shownText = (): string | null => panel()?.querySelector('[data-operator-say-text]')?.textContent ?? null;
const okButton = (): HTMLButtonElement | null => panel()?.querySelector('button') ?? null;

let toast: OperatorToast | null = null;
const sessions: ReturnType<typeof createPrototypeLobbySession>[] = [];
function rig(messages: unknown) {
  const calls: Call[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    const call = { path: new URL(String(url)).pathname, body: JSON.parse(String(init.body)) as Record<string, unknown> };
    calls.push(call);
    if (call.path === '/account/login') return json({ status: 0, ticket: SESSION, ...(messages !== undefined ? { messages } : {}) });
    return json({ status: 0 });
  }) as typeof fetch;
  toast = operatorToast(document, fakePad(), null);
  const session = createPrototypeLobbySession(BASE, { fetch: fetchFn, modMessages: liteModMessages(toast) });
  sessions.push(session);
  return { session, calls };
}
const words = (m: unknown): string => moderationWords(m as ModerationMessage, localZoneOffset);

beforeEach(() => { document.body.innerHTML = ''; });
afterEach(async () => { await Promise.all(sessions.splice(0).map((s) => s.close())); toast?.dispose(); toast = null; });

describe('the Lite page shows each sign-in moderation message as the main page does', () => {
  it('signs in with the main page\'s own body (`rolling` as the main page\'s)', async () => {
    const { session, calls } = rig([warn]);
    await session.login('LitePlayerOne', PASS);
    expect(calls[0]).toEqual({ path: '/account/login', body: { name: 'LitePlayerOne', password: PASS, savePassword: false, rolling: true } });
  });

  it('shows a pending warning in the toast, its words as the main page says them, with an OK button', async () => {
    const { session } = rig([warn]);
    await session.login('LitePlayerOne', PASS);
    expect(panel()).not.toBeNull();
    expect(shownText()).toBe(words(warn));
    expect(shownText()).toContain('spam in the lobby chat');
    expect(okButton()?.textContent).toBe('OK');
  });

  it('shows two messages one at a time, oldest first; OK closes one and shows the next', async () => {
    const { session } = rig([warn, mute]);
    await session.login('LitePlayerOne', PASS);
    expect(document.querySelectorAll('[data-operator-say]')).toHaveLength(1);
    expect(shownText()).toBe(words(warn));
    okButton()!.click();
    expect(shownText()).toBe(words(mute));
    okButton()!.click();
    expect(panel()).toBeNull();
  });

  it('sends central nothing for a message, shown or dismissed: the main page has no acknowledgement call', async () => {
    const { session, calls } = rig([warn]);
    await session.login('LitePlayerOne', PASS);
    expect(shownText()).toBe(words(warn));
    okButton()!.click();
    expect(calls.map((c) => c.path)).toEqual(['/account/login']);
  });

  it('shows nothing and sends nothing when there is no message, or none of the shape', async () => {
    for (const messages of [undefined, [], [{ id: 0, kind: 'warn', at: AT, until: null }], [{ id: 9, kind: 'nonsense', at: AT, until: null }], 'warn']) {
      document.body.innerHTML = '';
      const { session, calls } = rig(messages);
      await session.login('LitePlayerOne', PASS);
      expect(panel()).toBeNull();
      expect(calls.map((c) => c.path)).toEqual(['/account/login']);
      toast?.dispose();
    }
  });

  it('a refused sign-in shows no message', async () => {
    const calls: Call[] = [];
    const fetchFn = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
      calls.push({ path: new URL(String(url)).pathname, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return json({ status: -978, messages: [warn] });
    }) as typeof fetch;
    toast = operatorToast(document, fakePad(), null);
    const session = createPrototypeLobbySession(BASE, { fetch: fetchFn, modMessages: liteModMessages(toast) }); sessions.push(session);
    await expect(session.login('LitePlayerOne', PASS)).rejects.toThrow('Wrong password');
    expect(panel()).toBeNull();
  });
});

/**
 * The finding fixed (session isolation): the Lite page's toast is page-wide, so the queue one sign-in leaves unread must
 * never show after another sign-in on the same console. Central's `/account/login` reply carries no account id at this
 * base (central `accountHttp.ts` :177: `status`, `ticket`, `ban`, `messages` only; each message is `id`, `kind`, `at`,
 * `until`, `reason`), so the Lite page cannot tell one account from another and drops the queue at EVERY new sign-in,
 * before that sign-in is sent; Stop alone keeps it. Each sign-in is a fresh session through `queue.signIn()`, as `./main`
 * makes them.
 */
describe('the Lite page keeps its moderation queue only within one sign-in', () => {
  const ban = { id: 21, kind: 'ban', at: AT, until: UNTIL, reason: 'invented reason for another account' };
  function signIn(queue: ReturnType<typeof liteModQueue>, messages: unknown, status = 0) {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      if (new URL(String(url)).pathname === '/account/login') return json(status === 0 ? { status, ticket: SESSION, ...(messages !== undefined ? { messages } : {}) } : { status });
      return json({ status: 0 });
    }) as typeof fetch;
    const session = createPrototypeLobbySession(BASE, { fetch: fetchFn, modMessages: queue.signIn() });
    sessions.push(session);
    return session;
  }
  const rigQueue = () => { toast = operatorToast(document, fakePad(), null); return liteModQueue(toast); };

  it('(a) another sign-in never sees the first one\'s unread message (the DOM and open())', async () => {
    const queue = rigQueue();
    const first = signIn(queue, [warn, mute]);
    await first.login('LitePlayerOne', PASS);
    expect(shownText()).toBe(words(warn));
    await first.close();
    await signIn(queue, undefined).login('LitePlayerTwo', PASS);
    expect(toast!.open()).toBeNull();
    expect(panel()).toBeNull();
    expect(document.body.textContent).not.toContain(words(mute));
  });

  it('(a2) another sign-in with its own message sees only its own; the first one\'s never follows it', async () => {
    const queue = rigQueue();
    const first = signIn(queue, [warn, mute]);
    await first.login('LitePlayerOne', PASS);
    await first.close();
    await signIn(queue, [ban]).login('LitePlayerTwo', PASS);
    expect(document.querySelectorAll('[data-operator-say]')).toHaveLength(1);
    expect(shownText()).toBe(words(ban));
    expect(toast!.open()?.id).toBe(sayId(ban));
    okButton()!.click();
    expect(toast!.open()).toBeNull();
    expect(panel()).toBeNull();
  });

  it('(a3) the queue is dropped when the next sign-in is sent, even when that sign-in is refused', async () => {
    const queue = rigQueue();
    const first = signIn(queue, [warn, mute]);
    await first.login('LitePlayerOne', PASS);
    await first.close();
    await expect(signIn(queue, undefined, -978).login('LitePlayerTwo', PASS)).rejects.toThrow('Wrong password');
    expect(toast!.open()).toBeNull();
    expect(panel()).toBeNull();
  });

  it('(b) Stop keeps the queue: the session closed, the unread message still follows the first', async () => {
    const queue = rigQueue();
    const first = signIn(queue, [warn, mute]);
    await first.login('LitePlayerOne', PASS);
    await first.close();
    expect(shownText()).toBe(words(warn));
    okButton()!.click();
    expect(shownText()).toBe(words(mute));
    expect(toast!.open()?.id).toBe(sayId(mute));
  });

  it('(b2) with no account id in the reply, a sign-in under the same name is a new sign-in: the queue is dropped', async () => {
    const queue = rigQueue();
    const first = signIn(queue, [warn, mute]);
    await first.login('LitePlayerOne', PASS);
    await first.close();
    await signIn(queue, undefined).login('LitePlayerOne', PASS);
    expect(toast!.open()).toBeNull();
    expect(panel()).toBeNull();
  });

  it('(d) one sign-in still shows each of its messages, oldest first', async () => {
    const queue = rigQueue();
    await signIn(queue, [warn, mute, ban]).login('LitePlayerOne', PASS);
    for (const m of [warn, mute, ban]) {
      expect(toast!.open()?.id).toBe(sayId(m));
      expect(shownText()).toBe(words(m));
      okButton()!.click();
    }
    expect(panel()).toBeNull();
  });

  it('a handler from an earlier sign-in shows nothing once a later sign-in has begun', async () => {
    const queue = rigQueue();
    const late = queue.signIn();
    queue.signIn();
    late([moderationOf(mute)]);
    expect(toast!.open()).toBeNull();
    expect(panel()).toBeNull();
  });
});
/** The toast's id of a sign-in's message (`../src/modMessages` `modMessageSay`, carrier `login`). */
const sayId = (m: unknown): number => modMessageSay(m as ModerationMessage, localZoneOffset, 'login').id;
const moderationOf = (m: unknown): ModerationMessage => m as ModerationMessage;

/**
 * The page's own wiring, through the page itself (the review's L1, the main controller's R2656): the blocks above hold
 * `liteModQueue` and the session apart from the page, and all of them still passed with main.ts :125's `modQueue ??=`
 * made `modQueue =` -- a fresh queue and toast at each sign-in, the first player's message left on screen under the
 * second's. So here `../src/xboxPrototype/main.ts` is loaded whole (a fresh copy per test, `vi.resetModules`) on its
 * own page's body (`xbox-renderer/index.html`, `?mode=walk`) and driven by its buttons; only the network is faked (a
 * `fetch` stand-in for central), never the page, the queue or the toast. What it holds (a browser adaptation, product
 * track): main.ts :125 keeps ONE queue across the page's sign-ins, and each press of Find takes its sign-in's handler
 * from it (`../src/xboxPrototype/modMessages.ts` :39-44: the toast disposed, every earlier handler made inert) -- at
 * :114, synchronously at the press, before :116 awaits the earlier session's logout (the first press, with no queue yet,
 * at :126) -- and before :129 sends the login; :108 and :139 keep Find disabled while a sign-in is in flight, and :99
 * (its fieldset) and :139 after Stop until a reload; `stop()` (:91-106) never touches the toast, so Stop keeps what is
 * unread. Each test ends with Stop (:308; the session logged out, its keep-alive cleared) while the
 * stand-in still answers, and each open message closed by OK (the toast's Escape and Cross listeners let go).
 */
describe('the Lite page itself (main.ts): one moderation queue across the page\'s sign-ins', { timeout: 30_000 }, () => {
  const html = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../xbox-renderer/index.html'), 'utf8');
  /** The page's body without its module script: main.ts is imported by the test instead. */
  const BODY = html.slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('<script'));
  const theirBan = { id: 21, kind: 'ban', at: AT, until: UNTIL, reason: 'invented reason for the second account' };
  type Answer = { status: number; messages?: unknown[]; ban?: unknown } | 'hold' | 'network';
  /** A request as central took it: its path, a sign-in's name, and the toast's texts on screen as it left the page. */
  interface PageCall { path: string; name: string | null; onScreen: (string | null)[] }
  const onScreen = (): (string | null)[] => [...document.querySelectorAll('[data-operator-say-text]')].map((n) => n.textContent);
  const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const findButton = (): HTMLButtonElement => el<HTMLButtonElement>('find-games');
  const until = async (done: () => boolean, ms = 10_000): Promise<void> => {
    const t = Date.now();
    while (!done()) {
      if (Date.now() - t > ms) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 5));
    }
  };

  /** A fake central at the page's origin: each sign-in answered from `answers[name]` (a reply, held, or a network failure). */
  function central(answers: Record<string, Answer[]>) {
    const calls: PageCall[] = [];
    const held: ((r: Response) => void)[] = [];
    const heldLogouts: ((r: Response) => void)[] = [];
    let channelFails = false, logoutsHeld = false;
    const fetchFn = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
      const path = new URL(String(url)).pathname;
      const body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
      const name = path === '/account/login' ? String(body['name']) : null;
      calls.push({ path, name, onScreen: onScreen() });
      if (path === '/account/logout' && logoutsHeld) return new Promise<Response>((r) => { heldLogouts.push(r); });
      if (name !== null) {
        const a = answers[name]?.shift() ?? { status: 0 };
        if (a === 'network') throw new TypeError('network');
        if (a === 'hold') return new Promise<Response>((r) => { held.push(r); });
        return json(a.status === 0
          ? { status: 0, ticket: SESSION, ...(a.messages ? { messages: a.messages } : {}) }
          : { status: a.status, ...(a.ban ? { ban: a.ban } : {}) });
      }
      if (path === '/lobby/join-channel') return channelFails ? new Response('', { status: 500 }) : json({ status: 0 });
      if (path === '/lobby/game-list') return json({ entries: [] });
      return json({ status: 0 });
    }) as unknown as typeof fetch;
    return {
      fetchFn, calls, held, heldLogouts,
      failChannel: (): void => { channelFails = true; },
      /** From now on each `/account/logout` is left unanswered (the earlier session's logout pending) until `releaseLogouts`. */
      holdLogouts: (): void => { logoutsHeld = true; },
      /** Every held logout answered, and later ones answered at once. */
      releaseLogouts: (): void => { logoutsHeld = false; while (heldLogouts.length > 0) heldLogouts.shift()!(json({ status: 0 })); },
      /** The held sign-in answered, accepted, with these messages. */
      release: (messages?: unknown[]): void => held.shift()!(json({ status: 0, ticket: SESSION, ...(messages ? { messages } : {}) })),
      login: (name: string): PageCall | undefined => calls.find((x) => x.path === '/account/login' && x.name === name),
      index: (path: string, name: string | null = null): number => calls.findIndex((x) => x.path === path && x.name === name),
      logins: (): number => calls.filter((x) => x.path === '/account/login').length,
    };
  }
  let page: ReturnType<typeof central> | null = null;
  async function openPage(c: ReturnType<typeof central>): Promise<void> {
    page = c;
    document.body.innerHTML = BODY;
    history.replaceState(null, '', '/?mode=walk');
    vi.stubGlobal('fetch', c.fetchFn);
    vi.resetModules();
    await import('../src/xboxPrototype/main');
  }
  /** A player's press of Find; `wait`: until it has sent something and Find is enabled again (main.ts :139). */
  async function find(c: ReturnType<typeof central>, name: string, password = PASS, wait = true): Promise<void> {
    el<HTMLInputElement>('player-name').value = name;
    el<HTMLInputElement>('player-password').value = password;
    const before = c.calls.length;
    findButton().click();
    if (wait) await until(() => c.calls.length > before && !findButton().disabled);
  }

  afterEach(async () => {
    const stop = document.getElementById('stop') as HTMLButtonElement | null;
    if (page && stop) {
      while (page.held.length > 0) page.release();
      page.releaseLogouts();
      if (!stop.disabled) stop.click();
      // Stop's handler (main.ts :308) words the status once `stop()` has logged the session out (:105).
      await until(() => document.getElementById('status')?.textContent?.includes('stopped') === true, 5_000);
    }
    for (let i = 0; i < 8 && okButton(); i++) okButton()!.click();
    page = null;
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
  });

  it('(p1) the first player\'s messages are gone before the second player\'s sign-in is sent; none shows after it', async () => {
    const c = central({ LitePlayerOne: [{ status: 0, messages: [warn, mute] }], LitePlayerTwo: [{ status: 0 }] });
    await openPage(c);
    await find(c, 'LitePlayerOne');
    expect(shownText()).toBe(words(warn));
    await find(c, 'LitePlayerTwo');
    expect(c.login('LitePlayerTwo')?.onScreen).toEqual([]);
    expect(c.index('/account/logout')).toBeGreaterThan(c.index('/account/login', 'LitePlayerOne'));
    expect(c.index('/account/logout')).toBeLessThan(c.index('/account/login', 'LitePlayerTwo'));
    expect(panel()).toBeNull();
    expect(document.body.textContent).not.toContain(words(warn));
    expect(document.body.textContent).not.toContain(words(mute));
  });

  it('(p2) a second player with a message of its own sees exactly one panel, its own; closing it shows nothing of the first', async () => {
    const c = central({ LitePlayerOne: [{ status: 0, messages: [warn, mute] }], LitePlayerTwo: [{ status: 0, messages: [theirBan] }] });
    await openPage(c);
    await find(c, 'LitePlayerOne');
    await find(c, 'LitePlayerTwo');
    expect(document.querySelectorAll('[data-operator-say]')).toHaveLength(1);
    expect(shownText()).toBe(words(theirBan));
    okButton()!.click();
    expect(panel()).toBeNull();
  });

  it('(p3) Find stays disabled while a sign-in is in flight, so no later sign-in can meet its late reply; the next one drops it', async () => {
    const c = central({ LitePlayerOne: ['hold'], LitePlayerTwo: [{ status: 0 }] });
    await openPage(c);
    await find(c, 'LitePlayerOne', PASS, false);
    await until(() => c.held.length === 1);
    expect(findButton().disabled).toBe(true);
    el<HTMLInputElement>('player-name').value = 'LitePlayerTwo';
    el<HTMLInputElement>('player-password').value = PASS;
    findButton().click();
    await new Promise((r) => setTimeout(r, 50));
    expect(c.logins()).toBe(1);
    c.release([warn]);
    await until(() => !findButton().disabled);
    expect(shownText()).toBe(words(warn));
    await find(c, 'LitePlayerTwo');
    expect(c.login('LitePlayerTwo')?.onScreen).toEqual([]);
    expect(panel()).toBeNull();
  });

  it('(p4) Stop while a sign-in is in flight: its reply\'s messages still show, one at a time; Find stays disabled until a reload', async () => {
    const c = central({ LitePlayerOne: ['hold'] });
    await openPage(c);
    await find(c, 'LitePlayerOne', PASS, false);
    await until(() => c.held.length === 1);
    el<HTMLButtonElement>('stop').click();
    c.release([warn, mute]);
    await until(() => shownText() !== null);
    expect(shownText()).toBe(words(warn));
    await until(() => el('status').textContent?.includes('stopped') === true);
    expect(c.index('/account/logout')).toBeGreaterThan(c.index('/account/login', 'LitePlayerOne'));
    expect(findButton().disabled).toBe(true);
    okButton()!.click();
    expect(shownText()).toBe(words(mute));
  });

  it('(p5) Stop after a sign-in keeps its unread messages, one at a time; Find is disabled with its fieldset, so nothing drops them', async () => {
    const c = central({ LitePlayerOne: [{ status: 0, messages: [warn, mute] }], LitePlayerTwo: [{ status: 0 }] });
    await openPage(c);
    await find(c, 'LitePlayerOne');
    expect(shownText()).toBe(words(warn));
    el<HTMLButtonElement>('stop').click();
    await until(() => el('status').textContent?.includes('stopped') === true);
    expect(c.index('/account/logout')).toBeGreaterThan(c.index('/account/login', 'LitePlayerOne'));
    // `stop()` disables the lobby's fieldset (main.ts :99), and with it Find: a press after Stop begins no sign-in.
    expect(el<HTMLFieldSetElement>('lobby-controls').disabled).toBe(true);
    el<HTMLInputElement>('player-name').value = 'LitePlayerTwo';
    el<HTMLInputElement>('player-password').value = PASS;
    findButton().click();
    await new Promise((r) => setTimeout(r, 50));
    expect(c.logins()).toBe(1);
    expect(shownText()).toBe(words(warn));
    okButton()!.click();
    expect(shownText()).toBe(words(mute));
    okButton()!.click();
    expect(panel()).toBeNull();
  });

  it('(p6) a refused second sign-in still drops the first player\'s messages before it is sent; its refusal is in the status line', async () => {
    const c = central({ LitePlayerOne: [{ status: 0, messages: [warn, mute] }], LitePlayerTwo: [{ status: -978 }] });
    await openPage(c);
    await find(c, 'LitePlayerOne');
    await find(c, 'LitePlayerTwo');
    expect(c.login('LitePlayerTwo')?.onScreen).toEqual([]);
    expect(panel()).toBeNull();
    expect(el('lobby-status').textContent).toContain('Wrong password');
  });

  it('(p7) a banned sign-in opens no panel: the ban\'s words, its public reason, in the status line; no game list', async () => {
    const c = central({ LitePlayerTwo: [{ status: -972, ban: { until: UNTIL, reason: 'invented public ban reason' } }] });
    await openPage(c);
    await find(c, 'LitePlayerTwo');
    expect(panel()).toBeNull();
    expect(el('lobby-status').textContent).toContain('invented public ban reason');
    expect(el<HTMLButtonElement>('join-game').disabled).toBe(true);
    expect(c.index('/lobby/join-channel')).toBe(-1);
  });

  it('(p8) a press of Find that sends nothing (the password field is emptied at each press, :110) still drops the unread', async () => {
    const c = central({ LitePlayerOne: [{ status: 0, messages: [warn, mute] }] });
    await openPage(c);
    c.failChannel();
    await find(c, 'LitePlayerOne');
    expect(shownText()).toBe(words(warn));
    expect(el<HTMLInputElement>('player-password').value).toBe('');
    const logins = c.logins();
    findButton().click();
    await until(() => !findButton().disabled && el('lobby-status').textContent === 'Enter a player name and password');
    expect(c.logins()).toBe(logins);
    expect(panel()).toBeNull();
  });

  it('(p9) a second sign-in that fails on the network still drops the first player\'s messages before it is sent', async () => {
    const c = central({ LitePlayerOne: [{ status: 0, messages: [warn, mute] }], LitePlayerTwo: ['network'] });
    await openPage(c);
    await find(c, 'LitePlayerOne');
    await find(c, 'LitePlayerTwo');
    expect(c.login('LitePlayerTwo')?.onScreen).toEqual([]);
    expect(panel()).toBeNull();
  });

  it('(p10) a sign-in with no message opens no panel and lists the room', async () => {
    const c = central({ LitePlayerOne: [{ status: 0 }] });
    await openPage(c);
    await find(c, 'LitePlayerOne');
    expect(panel()).toBeNull();
    expect(el('lobby-status').textContent).toBe('No existing games in this briefing room.');
  });

  /**
   * Codex's finding on C87 (2026-12-16): (p1) samples the screen only when the next login leaves the page, after the
   * earlier session's logout has been answered, so it cannot see that wait. Here the logout is held pending: the press of
   * Find itself must drop the first player's queue -- synchronously, before the logout is awaited -- so the next player
   * never reads it, OK has nothing of it to reveal, and a Stop during the wait cannot skip the drop.
   */
  const throughOk = (): (string | null)[] => {
    const seen: (string | null)[] = [];
    for (let i = 0; i < 8 && okButton(); i++) { seen.push(shownText()); okButton()!.click(); }
    return seen;
  };
  /** The first player signed in with two messages; the second presses Find; returns the toast's texts as the press returned. */
  async function pressFindHoldingLogout(c: ReturnType<typeof central>): Promise<(string | null)[]> {
    await find(c, 'LitePlayerOne');
    expect(shownText()).toBe(words(warn));
    c.holdLogouts();
    el<HTMLInputElement>('player-name').value = 'LitePlayerTwo';
    el<HTMLInputElement>('player-password').value = PASS;
    findButton().click();
    const atPress = onScreen();   // only the press's own synchronous part has run
    await until(() => c.heldLogouts.length === 1);
    return atPress;
  }

  it('(p11) Find drops the first player\'s messages at the press: none on screen, and OK reveals none, while its logout is pending', async () => {
    const c = central({ LitePlayerOne: [{ status: 0, messages: [warn, mute] }], LitePlayerTwo: [{ status: 0 }] });
    await openPage(c);
    expect(await pressFindHoldingLogout(c)).toEqual([]);
    expect(c.calls.find((x) => x.path === '/account/logout')?.onScreen).toEqual([]);
    expect(c.logins()).toBe(1);
    expect(panel()).toBeNull();
    expect(throughOk()).toEqual([]);
    expect(document.body.textContent).not.toContain(words(warn));
    expect(document.body.textContent).not.toContain(words(mute));
    c.releaseLogouts();
    await until(() => c.logins() === 2 && !findButton().disabled);
    expect(c.login('LitePlayerTwo')?.onScreen).toEqual([]);
    expect(panel()).toBeNull();
    expect(document.body.textContent).not.toContain(words(mute));
  });

  it('(p12) Stop while the first player\'s logout is pending still leaves its queue dropped; no sign-in is sent', async () => {
    const c = central({ LitePlayerOne: [{ status: 0, messages: [warn, mute] }], LitePlayerTwo: [{ status: 0 }] });
    await openPage(c);
    await pressFindHoldingLogout(c);
    el<HTMLButtonElement>('stop').click();
    c.releaseLogouts();
    await until(() => el('status').textContent?.includes('stopped') === true);
    await new Promise((r) => setTimeout(r, 50));
    expect(c.logins()).toBe(1);
    expect(findButton().disabled).toBe(true);
    expect(panel()).toBeNull();
    expect(throughOk()).toEqual([]);
    expect(document.body.textContent).not.toContain(words(warn));
    expect(document.body.textContent).not.toContain(words(mute));
  });
});
