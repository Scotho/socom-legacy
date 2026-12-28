// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { MEDIUS_STATUS } from '@s2u/ui';
import { fetchAccountService, pageLoginService } from '../src/connectHost';
import { createSession, pageSession } from '../src/modern/session';
import { savedPasswordStandIn } from '../src/personaHost';
import { tooManyTriesWords } from '../src/tooManyTries';
import { createPrototypeLobbySession } from '../src/xboxPrototype/lobbySession';

/**
 * PSYNC-2, the page's half (product track, a browser adaptation; LATER 3237 (3)): central's 429 on a sign-in or a
 * registration says what it is and how long to wait when central says that, never a wrong name or password -- on the
 * launcher, on the page beside the game's own LOGIN, and on the Xbox Lite page. The game's status and its dialog stay.
 */
const BASE = 'https://play.test';
const typed = { name: 'North', password: 'x' };
const MANY = 'The server is not taking more tries right now. Wait a few minutes, then try again.';
const limited = (status: number, wait?: string) => async () =>
  Response.json({ status }, { status: 429, ...(wait === undefined ? {} : { headers: { 'retry-after': wait } }) });
function line() {
  const said: (string | null)[] = [];
  return { said, line: { show: (words?: string) => { said.push(words ?? ''); }, clear: () => { said.push(null); } } };
}

describe('the words', () => {
  it.each<[number | null, string]>([
    [null, MANY], [1, 'The server is not taking more tries right now. Wait 1 second, then try again.'], [59, 'The server is not taking more tries right now. Wait 59 seconds, then try again.'],
    [60, 'The server is not taking more tries right now. Wait 1 minute, then try again.'], [61, 'The server is not taking more tries right now. Wait 2 minutes, then try again.'],
    [899, 'The server is not taking more tries right now. Wait 15 minutes, then try again.'],
  ])('%s', (wait, words) => { expect(tooManyTriesWords(wait)).toBe(words); });
});

describe('beside the game\'s LOGIN', () => {
  it('a sign-in and a registration: the page\'s line says it; the game still gets central\'s status', async () => {
    const l = line();
    const service = fetchAccountService(BASE, limited(MEDIUS_STATUS.LoginFailed, '300'), undefined, l.line);
    expect(await service.login(typed)).toEqual({ status: MEDIUS_STATUS.LoginFailed, tooMany: { waitS: 300 } });
    expect(l.said).toEqual([null, 'The server is not taking more tries right now. Wait 5 minutes, then try again.']);
    const create = fetchAccountService(BASE, limited(MEDIUS_STATUS.RegistrationFailed), undefined, l.line);
    expect(await create.register(typed)).toEqual({ status: MEDIUS_STATUS.RegistrationFailed, tooMany: { waitS: null } });
    expect(l.said.at(-1)).toBe(MANY);
  });

  it.each(['', '0', '-5', '1.5', 'soon', 'Wed, 21 Oct 2026 07:28:00 GMT', '999999999'])('a Retry-After of %j names no time', async wait => {
    expect((await fetchAccountService(BASE, limited(MEDIUS_STATUS.LoginFailed, wait)).login(typed)).tooMany).toEqual({ waitS: null });
  });

  it('a front\'s own 429, with no status, is the same; every other refusal says nothing of tries', async () => {
    const l = line();
    const service = (r: () => Promise<Response>) => fetchAccountService(BASE, r, undefined, l.line);
    expect(await service(async () => new Response(null, { status: 429 })).login(typed)).toEqual({ status: MEDIUS_STATUS.Fail, tooMany: { waitS: null } });
    expect(l.said).toEqual([MANY]);
    for (const status of [MEDIUS_STATUS.InvalidPassword, MEDIUS_STATUS.AccountNotFound]) {
      expect(await service(async () => Response.json({ status })).login(typed)).toEqual({ status });
    }
    expect(l.said).toEqual([MANY, null, null]);
  });
});

it('a refused registration names itself closed, in central\'s own word', async () => {
  const l = line();
  const service = fetchAccountService(BASE, async () => Response.json({ status: MEDIUS_STATUS.RegistrationFailed, registrationClosed: true }), undefined, l.line);
  expect(await service.register(typed)).toEqual({ status: MEDIUS_STATUS.RegistrationFailed });
  expect(l.said.at(-1)).toBe('Registration is closed here. Sign in with an existing profile or try again later.');
});

describe('the launcher', () => {
  it('a sign-in, a remembered sign-in and a registration say it, never a wrong name or password; its own line stays away', async () => {
    const l = line();
    const asked = (status: number) => fetchAccountService(BASE, limited(status, '120'), undefined, l.line, { panel: true });
    const session = () => createSession(asked(MEDIUS_STATUS.LoginFailed), { services: { remember: asked(MEDIUS_STATUS.LoginFailed) } });
    const words = { ok: false, error: { code: 'too-many', message: 'The server is not taking more tries right now. Wait 2 minutes, then try again.' } };
    expect(await session().signIn(typed)).toMatchObject(words);
    expect(await session().quickSignIn!('North')).toMatchObject(words);
    expect(await createSession(asked(MEDIUS_STATUS.RegistrationFailed)).create(typed)).toMatchObject(words);
    expect(l.said.filter(s => s !== null)).toEqual([]);
  });
});

it('the page\'s own session (the launcher and the overlay) keeps the words to its panel', async () => {
  vi.stubGlobal('fetch', limited(MEDIUS_STATUS.LoginFailed));
  try {
    expect(await pageSession(window).signIn(typed)).toMatchObject({ ok: false, error: { code: 'too-many', message: MANY } });
    expect(document.body.textContent).toBe('');
  } finally { vi.unstubAllGlobals(); }
});

describe('the Xbox Lite page', () => {
  const said = (path: string, answer: () => Promise<Response>, register = false) => createPrototypeLobbySession(BASE, {
    fetch: async url => new URL(String(url)).pathname === path ? answer() : Response.json({ status: 0, ticket: 't' }),
  }).login('North', 'x', register).then(() => '', (e: Error) => e.message);

  it('says it for a sign-in and a registration, and a closed registration as closed', async () => {
    expect(await said('/account/login', limited(MEDIUS_STATUS.InvalidPassword, '30'))).toBe('The server is not taking more tries right now. Wait 30 seconds, then try again.');
    expect(await said('/account/create', limited(MEDIUS_STATUS.RegistrationFailed), true)).toBe(MANY);
    const closed = async () => Response.json({ status: MEDIUS_STATUS.RegistrationFailed, registrationClosed: true });
    expect(await said('/account/create', closed, true)).toBe('Registration is closed here. Sign in with an existing profile or try again later.');
  });
});

describe('the ONLINE handoff of a password sign-in', () => {
  const online = () => {
    let live = true;
    return { name: 'North', pending: () => live, cancel: () => { live = false; },
      resume: async (verify: (ticket: string) => Promise<boolean>) => await verify('ticket') ? { status: MEDIUS_STATUS.Success, ticket: 'ticket' } : { status: MEDIUS_STATUS.Fail } };
  };
  const run = async (answers: Record<string, number>) => {
    const request = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: answers[new URL(String(url)).pathname] ?? 404 }));
    const reply = await pageLoginService('', { protocol: 'https:', host: 'play.test' }, false, request, null, null, undefined, online())
      .login({ name: 'North', password: savedPasswordStandIn(1) });
    return { reply, asked: request.mock.calls.map(([url, init]) => [new URL(String(url)).pathname, String(init?.body)]) };
  };
  const OWN = '/account/online-handoff';

  it('central takes it at its own route, asked once', async () => {
    const r = await run({ [OWN]: 204 });
    expect(r.reply.status).toBe(MEDIUS_STATUS.Success);
    expect(r.asked.filter(([path]) => path === OWN)).toEqual([[OWN, '{"name":"North"}']]);
  });
});
