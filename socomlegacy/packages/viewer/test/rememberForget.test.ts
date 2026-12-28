// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fetchAccountService } from '../src/connectHost';
import { createSession } from '../src/modern/session';
import { PAGE_SETTING_KEYS, pageSettings } from '../src/pageStore';
import { FORGET_PENDING_KEY, dropForgetMark, forgetMarks, markForget } from '../src/rememberForget';

/**
 * LATER 2355 (the main controller's R3266-R3268; a browser adaptation, GUARDED: sign-in and auth): the pending forget's
 * marks -- one a name, in this browser's page settings -- kept when central did not answer a profile delete's forget, and
 * dropped by the 204, by that name's remembered sign-in (the player's newer choice wins, R3267), and by Forget this device
 * for the signed-in name only (R3268 (A)). The adapter's retries are `test/console/adapters/profile.test.ts`'s.
 * Invented names; a fake central; nothing leaves the machine.
 */

/** fetch's credentials mode of a remembered sign-in and a forget, named (as `src/connectHost.ts`'s `WITH_COOKIES`). */
const INCLUDE = 'include' as const;
type Store = { get(key: string): string | null; set(key: string, value: string): { ok: boolean } };
function memory(init: Record<string, string> = {}): Store & { data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  return { data, get: (k) => data.get(k) ?? null, set: (k, v) => { data.set(k, v); return { ok: true }; } };
}

beforeEach(() => { globalThis.localStorage.clear(); });
afterEach(() => { globalThis.localStorage.clear(); });

describe('the marks: one a name, in the page settings', () => {
  it('is a page key of its own, listed in the inventory', () => {
    expect(FORGET_PENDING_KEY).toBe('s2u.console.forgetPending.v1');
    expect(PAGE_SETTING_KEYS).toContain(FORGET_PENDING_KEY);
  });

  it('marks a name once (central\'s ASCII case fold), drops it whatever its case, and leaves the others', () => {
    const s = memory();
    expect(forgetMarks(s)).toEqual([]);
    markForget('Hawk', s);
    markForget('Hawk', s);
    markForget('HAWK', s);
    markForget('Viper', s);
    expect(forgetMarks(s)).toEqual(['Hawk', 'Viper']);
    expect(JSON.parse(s.data.get(FORGET_PENDING_KEY)!)).toEqual(['Hawk', 'Viper']);
    dropForgetMark('hawk', s);
    expect(forgetMarks(s)).toEqual(['Viper']);
    dropForgetMark('Nobody', s);
    expect(forgetMarks(s)).toEqual(['Viper']);
  });

  it('reads a value it did not write as no marks, and a mark writes over it', () => {
    for (const bad of ['not json', '{"a":1}', '[1,2]', '"Hawk"', '["Hawk",7]']) {
      const s = memory({ [FORGET_PENDING_KEY]: bad });
      expect(forgetMarks(s), bad).toEqual(bad === '["Hawk",7]' ? ['Hawk'] : []);
      markForget('Viper', s);
      expect(forgetMarks(s), bad).toContain('Viper');
    }
  });

  it('L1 (R3275): says whether the name is marked -- true when written or already held, false when the browser refused the write', () => {
    const s = memory();
    expect(markForget('Hawk', s)).toBe(true);
    expect(markForget('HAWK', s)).toBe(true);                        // already held, nothing written
    const refusing = { get: () => null, set: () => ({ ok: false }) };
    expect(markForget('Hawk', refusing)).toBe(false);
  });

  it('defaults to the page\'s settings', () => {
    markForget('Hawk');
    expect(pageSettings.get(FORGET_PENDING_KEY)).toBe('["Hawk"]');
    expect(forgetMarks()).toEqual(['Hawk']);
    dropForgetMark('Hawk');
    expect(forgetMarks()).toEqual([]);
  });
});

/** A fake central's `/account/login` (and the logout) over the real account service; the request bodies kept. */
function central(status = 0): { fetchFn: typeof fetch; asked: { path: string; body: Record<string, unknown>; credentials: RequestCredentials | undefined }[] } {
  const asked: { path: string; body: Record<string, unknown>; credentials: RequestCredentials | undefined }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(input)).pathname;
    asked.push({ path, body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>, credentials: init.credentials });
    if (path === '/account/login') {
      return new Response(JSON.stringify(status === 0 ? { status, ticket: 'tkt-1' } : { status }), { status: 200 });
    }
    return new Response(JSON.stringify({ status: 0 }), { status: 200 });
  }) as typeof fetch;
  return { fetchFn, asked };
}

describe('R3267: a remembered sign-in of the name drops its mark (the player\'s newer choice wins)', () => {
  it('a sign-in with remember-me, password or quick, that central accepts drops that name\'s mark only', async () => {
    for (const password of ['pw-1', '']) {
      markForget('Hawk');
      markForget('Viper');
      const c = central();
      const svc = fetchAccountService('https://lobby.test', c.fetchFn, undefined, undefined, { credentials: INCLUDE });
      expect((await svc.login({ name: 'HAWK', password })).status).toBe(0);
      expect(c.asked[0]).toMatchObject({ path: '/account/login', credentials: INCLUDE, body: { savePassword: true } });
      expect(forgetMarks(), password).toEqual(['Viper']);
      dropForgetMark('Viper');
    }
  });

  it('keeps the mark: a plain sign-in (the old cookie never shown, its chain lives) and a refused remembered one', async () => {
    markForget('Hawk');
    const plain = central();
    expect((await fetchAccountService('https://lobby.test', plain.fetchFn).login({ name: 'Hawk', password: 'pw-1' })).status).toBe(0);
    expect(plain.asked[0]).toMatchObject({ credentials: INCLUDE, body: { savePassword: false, rolling: true } });
    const refused = central(-978);
    expect((await fetchAccountService('https://lobby.test', refused.fetchFn, undefined, undefined, { credentials: INCLUDE }).login({ name: 'Hawk', password: '' })).status).toBe(-978);
    expect(forgetMarks()).toEqual(['Hawk']);
  });
});

describe('R3268 (A): Forget this device drops the signed-in name\'s mark only', () => {
  const session = (c: ReturnType<typeof central>) => {
    const svc = fetchAccountService('https://lobby.test', c.fetchFn);
    const forget = fetchAccountService('https://lobby.test', c.fetchFn, undefined, undefined, { forget: true });
    return createSession(svc, { services: { forget }, every: () => () => {}, after: () => () => {} });
  };

  it('Forget this device: the signed-in name\'s mark goes (its cookie cleared by that forget); the other names\' stay', async () => {
    markForget('Hawk');
    markForget('Viper');
    const c = central();
    const s = session(c);
    expect((await s.signIn({ name: 'Hawk', password: 'pw-1' })).ok).toBe(true);
    s.accept?.();
    await s.signOut({ forget: true });
    expect(c.asked.at(-1)).toMatchObject({ path: '/account/logout', credentials: INCLUDE, body: { forget: true } });
    expect(forgetMarks()).toEqual(['Viper']);
  });

  it('L2 (R3275): a forget logout answered with no status (central failing) keeps the mark; only an answer drops it', async () => {
    markForget('Hawk');
    const c = central();
    const failing = (async () => new Response('busy', { status: 500 })) as typeof fetch;
    const t = createSession(fetchAccountService('https://lobby.test', c.fetchFn), {
      services: { forget: fetchAccountService('https://lobby.test', failing, undefined, undefined, { forget: true }) }, every: () => () => {}, after: () => () => {},
    });
    expect((await t.signIn({ name: 'Hawk', password: 'pw-1' })).ok).toBe(true);
    t.accept?.();
    await t.signOut({ forget: true });
    expect(forgetMarks()).toEqual(['Hawk']);
  });

  it('the plain sign-out keeps every mark', async () => {
    markForget('Hawk');
    const c = central();
    const s = session(c);
    expect((await s.signIn({ name: 'Hawk', password: 'pw-1' })).ok).toBe(true);
    s.accept?.();
    await s.signOut();
    expect(c.asked.at(-1)).toMatchObject({ path: '/account/logout', credentials: 'omit' });
    expect(forgetMarks()).toEqual(['Hawk']);
  });
});
