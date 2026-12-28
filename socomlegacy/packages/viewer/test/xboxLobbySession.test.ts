// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { RENEW_EVERY_MS_ADAPTATION } from '../src/connectHost';
import { createPrototypeLobbySession } from '../src/xboxPrototype/lobbySession';

const BASE = 'https://experiment.example';
const PASSWORD = '<test-password>', TICKET = 'invented-session-ticket';
// Public synthetic envelope: shape-only tests, never a signed credential.
const ENVELOPE = 'header.payload.signature';
const sessions: ReturnType<typeof createPrototypeLobbySession>[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function entry(level = 71) {
  return { status: 0, mediusWorldId: 3, gameName: 'Test room$~US CENTRAL', gameLevel: level, playerCount: 1,
    minPlayers: 2, maxPlayers: 16, playerSkillLevel: 0, rulesSet: 1, genericField1: 1, genericField2: 65000,
    genericField3: 0, securityLevel: 0, worldStatus: 1, gameHostType: 0, gameStats: '', endOfList: true };
}
interface Call { path: string; init: RequestInit; body: Record<string, unknown> }
function rig(answer?: (call: Call) => Response | Promise<Response> | undefined, developmentDoors = false) {
  const calls: Call[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    const path = new URL(String(url)).pathname;
    expect(new URL(String(url)).origin).toBe(BASE);
    const call = { path, init, body: JSON.parse(String(init.body)) as Record<string, unknown> }; calls.push(call);
    const overridden = answer?.(call);
    if (overridden) return overridden;
    if (path === '/account/login') return json({ status: 0, ticket: TICKET });
    if (path === '/lobby/game-list') return json({ entries: [entry()] });
    return json({ status: 0, mediusWorldId: path === '/lobby/join-game' ? 3 : 1 });
  }) as typeof fetch;
  const session = createPrototypeLobbySession(BASE, { fetch: fetchFn, developmentDoors }); sessions.push(session);
  return { session, calls };
}
async function listed(session: ReturnType<typeof createPrototypeLobbySession>) {
  await session.login('RendererTest', PASSWORD);
  await session.games();
}
afterEach(async () => { await Promise.all(sessions.splice(0).map(s => s.close())); vi.useRealTimers(); });

/** fetch's mode that sends the cookies. */
const INCLUDE = 'include' as const;

describe('experiment-only authenticated lobby session', () => {
  it('uses a separate account session and the selected existing game, without creating a room', async () => {
    const { session, calls } = rig();
    await session.login('RendererTest', PASSWORD);
    expect(await session.games()).toEqual([{ id: 3, name: 'Test room', map: 'MP71', players: 1 }]);
    expect(await session.join(3, 'MP71')).toEqual({ url: 'wss://experiment.example/ws', name: 'RendererTest', map: 'MP71', game: { id: 3, ticket: TICKET } });
    expect(calls.some(c => c.path === '/lobby/create-game')).toBe(false);
    expect(calls[0]?.body).toEqual({ name: 'RendererTest', password: PASSWORD, savePassword: false, rolling: true });
    for (const call of calls) { expect(call.init.credentials).toBe(call.path === '/account/login' ? INCLUDE : 'omit'); expect(call.init.cache).toBe('no-store'); }
    expect(JSON.stringify(session)).not.toContain(PASSWORD);
    expect(JSON.stringify(session)).not.toContain(TICKET);
    await session.close();
    expect(calls.slice(-2).map(c => c.path)).toEqual(['/lobby/leave-game', '/account/logout']);
    expect(calls.slice(-2).map(c => c.init.keepalive)).toEqual([true, true]);
    expect(calls.at(-1)?.body).toEqual({ ticket: TICKET });
  });

  it('ROLLING-SIGN-IN: an open session renews its sign-in once an hour, with the cookies; a refusal never ends it', async () => {
    vi.useFakeTimers();
    const { session, calls } = rig(c => (c.path === '/account/renew' ? new Response(null, { status: 403 }) : undefined));
    await session.login('RendererTest', PASSWORD);
    await vi.advanceTimersByTimeAsync(RENEW_EVERY_MS_ADAPTATION * 2 + 120_000);
    const renewals = calls.filter(c => c.path === '/account/renew');
    expect(renewals.map(c => [c.init.credentials, c.body])).toEqual([[INCLUDE, { ticket: TICKET }], [INCLUDE, { ticket: TICKET }]]);
    expect(calls.some(c => c.path === '/account/logout')).toBe(false);
  });

  it('only registers when explicitly requested, and preserves a refused account status without secrets', async () => {
    const { session, calls } = rig(c => c.path === '/account/create' ? json({ status: -989 }) : undefined);
    await expect(session.login('RendererTest', PASSWORD, true)).rejects.toThrow('status -989');
    expect(calls.map(c => c.path)).toEqual(['/account/create']);
  });

  // LATER 2061 (R573 / R586): a refused sign-in reads as the sign-in panel's words, never '/account/login: status -972'.
  it('a banned sign-in reads as the ban words with the ticket line (and the public reason), not a status number', async () => {
    const ticketLine = 'Any questions or concerns? Open a ticket on the SOCOM II Legacy Discord.';
    const banned = rig(c => c.path === '/account/login' ? json({ status: -972, ban: { until: null } }) : undefined);
    const plain = await banned.session.login('RendererTest', PASSWORD).then(() => '', (e: Error) => e.message);
    expect(plain).toBe(`This account is banned. ${ticketLine}`);
    const reasoned = rig(c => c.path === '/account/login' ? json({ status: -972, ban: { until: null, reason: 'cheating' } }) : undefined);
    const withReason = await reasoned.session.login('RendererTest', PASSWORD).then(() => '', (e: Error) => e.message);
    expect(withReason).toBe(`This account is banned.\nReason: cheating\n${ticketLine}`);
    const noBan = rig(c => c.path === '/account/login' ? json({ status: -972 }) : undefined);   // an older central: no `ban`
    expect(await noBan.session.login('RendererTest', PASSWORD).then(() => '', (e: Error) => e.message)).toBe(`This account is banned. ${ticketLine}`);
    for (const m of [plain, withReason]) expect(m).not.toMatch(/status|-972/);
  });

  // LATER 2061, Codex's FAIL: a rate-limited answer never shows '/account/login: HTTP 429'. PSYNC-2 (LATER 3237 (3)): it says
  // too many tries, whatever status its body carries, never a wrong password.
  it('a rate-limited sign-in (HTTP 429) shows the panel words, never the HTTP code', async () => {
    const said = async (body: unknown) => {
      const { session } = rig(c => c.path === '/account/login' ? json(body, 429) : undefined);
      return session.login('RendererTest', PASSWORD).then(() => '', (e: Error) => e.message);
    };
    for (const body of [{}, { status: -978 }]) expect(await said(body)).toBe('The server is not taking more tries right now. Wait a few minutes, then try again.');
    for (const m of [await said({}), await said({ error: 'slow down' })]) expect(m).not.toMatch(/HTTP|429|slow down/);
  });

  // LATER 2061, seat-door's nit (17:37Z): the page shows the words in #lobby-status (main.ts, textContent); a ban with its
  // public reason is three lines, and the status line keeps them three (white-space: pre-line), never one run-on line.
  it('the Lite page keeps a ban message\'s three lines: #lobby-status is white-space: pre-line', async () => {
    const reasoned = rig(c => c.path === '/account/login' ? json({ status: -972, ban: { until: null, reason: 'cheating' } }) : undefined);
    const message = await reasoned.session.login('RendererTest', PASSWORD).then(() => '', (e: Error) => e.message);
    expect(message.split('\n')).toHaveLength(3);
    const page = readFileSync(new URL('../xbox-renderer/index.html', import.meta.url), 'utf8');
    expect(page).toMatch(/#lobby-status\{[^}]*white-space:\s*pre-line/);
    expect(page).toContain('<p id="lobby-status" role="status">');
  });

  it('the other refused sign-ins read as the panel words: wrong password, no such account, any other a plain failure', async () => {
    const said = async (status: number) => {
      const { session } = rig(c => c.path === '/account/login' ? json({ status }) : undefined);
      return session.login('RendererTest', PASSWORD).then(() => '', (e: Error) => e.message);
    };
    expect(await said(-978)).toBe('Wrong password');
    expect(await said(-998)).toBe('No account by that name');
    expect(await said(-966)).toBe('Sign-in failed. Try again');
    const { session } = rig(c => c.path === '/account/login' ? json({ status: 'x' }) : undefined);
    await expect(session.login('RendererTest', PASSWORD)).rejects.toThrow('/account/login: invalid status');
  });

  it('uses a validated placed-game door with its seat token and no login ticket', async () => {
    const { session } = rig(c => c.path === '/lobby/join-game' ? json({ status: 0, mediusWorldId: 3,
      door: 'wss://us-test.play.socom2legacy.com/g/3', token: ENVELOPE }) : undefined);
    await listed(session);
    expect(await session.join(3, 'MP71')).toEqual({ url: 'wss://us-test.play.socom2legacy.com/g/3', map: 'MP71', name: 'RendererTest',
      game: { id: 3, token: ENVELOPE } });
  });

  it('allows only the existing loopback door form under the explicit development option', async () => {
    const answer = (c: Call) => c.path === '/lobby/join-game' ? json({ status: 0, mediusWorldId: 3,
      door: 'ws://127.0.0.1:5343/g/3', token: ENVELOPE }) : undefined;
    const ordinary = rig(answer).session;
    await listed(ordinary);
    await expect(ordinary.join(3, 'MP71')).rejects.toThrow('Invalid game door or token');
    const development = rig(answer, true).session;
    await listed(development);
    expect((await development.join(3, 'MP71')).url).toBe('ws://127.0.0.1:5343/g/3');
  });

  it.each([
    { door: 'wss://untrusted.example/g/3', token: ENVELOPE },
    { door: 'wss://us-test.play.socom2legacy.com/g/4', token: ENVELOPE },
    { door: 'wss://us-test.play.socom2legacy.com/g/3', token: 'none' },
    { door: 'wss://us-test.play.socom2legacy.com/g/3' },
    { token: ENVELOPE },
  ])('rejects an invalid placed seat and leaves its reservation on close: %j', async fields => {
    const { session, calls } = rig(c => c.path === '/lobby/join-game' ? json({ status: 0, mediusWorldId: 3, ...fields }) : undefined);
    await listed(session);
    await expect(session.join(3, 'MP71')).rejects.toThrow('Invalid game door or token');
    await session.close();
    expect(calls.slice(-2).map(c => c.path)).toEqual(['/lobby/leave-game', '/account/logout']);
  });

  it('rejects a stale map selection before reserving a game seat', async () => {
    let lists = 0;
    const { session, calls } = rig(c => c.path === '/lobby/game-list' ? json({ entries: [entry(++lists > 1 ? 2 : 71)] }) : undefined);
    await listed(session);
    await expect(session.join(3, 'MP71')).rejects.toThrow('Selected game changed');
    expect(calls.some(c => c.path === '/lobby/join-game')).toBe(false);
  });

  it('does not join an unlisted selection or accept a mismatched joined game id', async () => {
    const { session, calls } = rig(c => c.path === '/lobby/join-game' ? json({ status: 0, mediusWorldId: 4 }) : undefined);
    await listed(session);
    await expect(session.join(4, 'MP71')).rejects.toThrow('Choose a listed game');
    expect(calls.some(c => c.path === '/lobby/join-game')).toBe(false);
    await expect(session.join(3, 'MP71')).rejects.toThrow('Joined game does not match');
  });

  it('waits for a pending login on close, then logs out its newly issued ticket', async () => {
    let reply!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { reply = resolve; });
    const { session, calls } = rig(c => c.path === '/account/login' ? pending : undefined);
    const login = session.login('RendererTest', PASSWORD);
    const rejected = expect(login).rejects.toThrow('Session closed');
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const closing = session.close();
    await expect(session.games()).rejects.toThrow('Session closed');
    reply(json({ status: 0, ticket: TICKET }));
    await rejected; await closing;
    expect(calls.map(c => c.path)).toEqual(['/account/login', '/account/logout']);
  });

  it('waits for a pending join before leave/logout, and never returns a late connection', async () => {
    let reply!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { reply = resolve; });
    const { session, calls } = rig(c => c.path === '/lobby/join-game' ? pending : undefined);
    await listed(session);
    const joining = session.join(3, 'MP71');
    const rejected = expect(joining).rejects.toThrow('Session closed');
    await vi.waitFor(() => expect(calls.at(-1)?.path).toBe('/lobby/join-game'));
    const closing = session.close();
    expect(calls.at(-1)?.path).toBe('/lobby/join-game');
    reply(json({ status: 0, mediusWorldId: 3 }));
    await rejected; await closing;
    expect(calls.slice(-3).map(c => c.path)).toEqual(['/lobby/join-game', '/lobby/leave-game', '/account/logout']);
  });

  it('renews only its own session and stops the timer when closed', async () => {
    vi.useFakeTimers();
    const { session, calls } = rig();
    await session.login('RendererTest', PASSWORD);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.at(-1)?.path).toBe('/lobby/update-user-state');
    expect(new Headers(calls.at(-1)?.init.headers).get('authorization')).toBe(`Bearer ${TICKET}`);
    await session.close(); const count = calls.length;
    await vi.advanceTimersByTimeAsync(60_000); expect(calls).toHaveLength(count);
  });

  it.each(['503', 'timeout'])('retries an uncertain heartbeat (%s) instead of ending the match session', async failure => {
    vi.useFakeTimers();
    let renewals = 0;
    const { session, calls } = rig(c => {
      if (c.path !== '/lobby/update-user-state') return;
      if (++renewals > 1) return new Response(null, { status: 204 });
      if (failure === '503') return json({}, 503);
      return new Promise<Response>((_resolve, reject) => {
        c.init.signal?.addEventListener('abort', () => reject(new Error('timed out')), { once: true });
      });
    });
    await session.login('RendererTest', PASSWORD);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(renewals).toBe(2);
    expect(calls.some(c => c.path === '/account/logout')).toBe(false);
    expect(await session.games()).toHaveLength(1);
  });

  it.each([401, 403, 404])('ends the session on a definite heartbeat loss (%i)', async status => {
    vi.useFakeTimers();
    const { session, calls } = rig(c => c.path === '/lobby/update-user-state' ? json({}, status) : undefined);
    await session.login('RendererTest', PASSWORD);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(session.games()).rejects.toThrow('Session closed');
    expect(calls.at(-1)?.path).toBe('/account/logout');
    expect(calls.at(-1)?.init.keepalive).toBe(true);
  });

  it('rejects authentication loss without exposing server body text', async () => {
    const { session } = rig(c => c.path === '/lobby/join-channel' ? json({ error: PASSWORD }, 401) : undefined);
    await session.login('RendererTest', PASSWORD);
    await expect(session.games()).rejects.toThrow('/lobby/join-channel: HTTP 401');
  });

  it('bounds stalled requests and does not repeat fetch error details', async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error(`request containing ${PASSWORD}`)), { once: true });
    })) as typeof fetch;
    const session = createPrototypeLobbySession(BASE, { fetch: fetchFn, requestTimeoutMs: 50 }); sessions.push(session);
    const login = session.login('RendererTest', PASSWORD);
    const rejected = expect(login).rejects.toThrow('/account/login: request timed out');
    await vi.advanceTimersByTimeAsync(50);
    await rejected;
  });

  it('makes close idempotent and never executes queued work after Stop', async () => {
    const { session, calls } = rig();
    const login = session.login('RendererTest', PASSWORD);
    const rejected = expect(login).rejects.toThrow('Session closed');
    const first = session.close(), second = session.close();
    expect(second).toBe(first);
    await rejected; await first;
    expect(calls).toEqual([]);
  });

  it.each(['file:///tmp/test', 'https://user:password@example.test', 'https://example.test?ticket=secret'])('rejects a non-origin server value %s', base => {
    expect(() => createPrototypeLobbySession(base)).toThrow('Use an HTTP(S) origin');
  });
});
