// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { personaNewHtml } from '../../src/console/render/profile';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { PageWays } from '../../src/console/signInWays';
import { mountShell } from './shell';

/**
 * The page with a name and a password alone (product track, a browser adaptation): `Adapters.ways` reads what central has
 * open (`GET /account/options`) and nothing else, and the launcher's words follow.
 */
let page: ConsolePage | undefined;
let ways: PageWays | undefined;
beforeEach(() => { mountShell(document); });
afterEach(() => { ways?.dispose(); page?.dispose(); page = ways = undefined; });

const says = (signIn: boolean, register: boolean) => ({ signIn: { password: signIn, provider: false }, register: { password: register, provider: false } });
const answer = (said: unknown): Response => said === undefined ? new Response(null, { status: 404 }) : Response.json(said);

async function open(said: unknown, o: { apart?: string } = {}) {
  const asked: string[] = [];
  ways = new PageWays(() => page?.render(), o.apart, async (url, init) => { asked.push((init?.method ?? 'GET') + ' ' + String(url)); return answer(said); });
  const a = sampleAdapters();
  const signIn = vi.fn(a.session.signIn);
  page = bootConsole(document, window, { ...a, ways, session: { ...a.session, signedIn: () => false, signIn } }, { keymap: false, close: vi.fn() });
  const read = o.apart === undefined ? await ways.observe() : undefined;
  page.ctl.openSignIn(); page.render();
  const text = (selector: string) => document.querySelector('#overlay ' + selector)?.textContent?.trim();
  return { asked, read, signIn, text, line: () => text('[data-signin-account]') };
}

/** The form filled in for the card's first profile, and sent. */
const send = (): void => {
  const { ctl } = page!;
  Object.assign(ctl.S.si, { persona: 0, target: 'password', text: 'a password' });
  ctl.siSubmit();
};

describe('the page with a name and a password alone', () => {
  it('open: the filled form is sent', async () => {
    const shown = await open(says(true, true));
    send();
    await vi.waitFor(() => expect(shown.signIn).toHaveBeenCalledOnce());
  });

  it('open: the form, and where to make a profile', async () => {
    const shown = await open(says(true, true));
    expect([shown.read, shown.asked]).toEqual([true, ['GET /account/options']]);
    expect(page!.ctl.S.overlay).toBe('signin');
    expect(shown.text('#cx-password')).toBeDefined();
    expect(shown.text('.cx-persona:last-child .cx-persona__name')).toBe('Add new');
    expect(shown.line()).toBe('No account yet? Start the game and choose ONLINE to create one.');
  });

  it('no new profiles: the form, and why there is nowhere to make one', async () => {
    const shown = await open(says(true, false));
    expect(shown.text('.cx-persona:last-child .cx-persona__name')).toBe('Use another profile');
    expect(shown.line()).toBe('This server is not taking new profiles. Sign in with one you already have.');
  });

  it('no sign-in by password: no form, and nothing is sent', async () => {
    const shown = await open(says(false, false));
    expect(shown.text('#cx-password')).toBeUndefined();
    send();
    expect(shown.signIn).not.toHaveBeenCalled();
  });

  it('a central that does not say: the form as it always was', async () => {
    const shown = await open(undefined);
    expect(shown.read).toBe(false);
    expect(shown.text('.cx-persona:last-child .cx-persona__name')).toBe('Add new');
    expect(shown.line()).toBe('No account yet? Start the game and choose ONLINE to create one.');
  });

  it('a central that gave no answer is asked again when the player comes back, and once it has answered no more', async () => {
    let up = false, asked = 0;
    const notify = vi.fn();
    ways = new PageWays(notify, undefined, async () => { asked++; return answer(up ? says(true, false) : undefined); }, window);
    window.dispatchEvent(new Event('focus'));
    expect(asked, 'not before the page has asked').toBe(0);
    expect(await ways.observe()).toBe(false);
    up = true;
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(ways!.registrationClosed).toBe(true));
    window.dispatchEvent(new Event('focus'));
    expect([asked, notify.mock.calls.length]).toEqual([2, 1]);
  });

  it('a central at another address is asked once Sign in opens, the form waiting for it', async () => {
    const shown = await open(says(true, false), { apart: 'https://central.test' });
    await vi.waitFor(() => expect(shown.line()).toBe('This server is not taking new profiles. Sign in with one you already have.'));
    expect(shown.asked).toEqual(['GET https://central.test/account/options']);
  });

  it('Home, Profile and New profile offer the card\'s profiles and the password sign-in, no other', async () => {
    await open(says(true, true));
    page!.ctl.S.overlay = null; page!.render();
    expect(document.body.innerHTML).not.toMatch(/linked:|manage-/);
    expect(personaNewHtml(page!.ctl.S, page!.ctl.A)).toContain('To create an online profile, start the game and choose ONLINE.');
  });
});
