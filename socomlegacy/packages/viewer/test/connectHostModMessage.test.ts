// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { moderationWords } from '@s2u/ui';
import { chatReplyOf, type BriefingRoomTransport } from '../src/briefingRoomHost';
import { fetchAccountService } from '../src/connectHost';
import { modMessageSay, withModMessages } from '../src/modMessages';

/**
 * MODERATION-CORE (W10 phase 1, LATER 1682; the owner's requirement of 2026-11-28: each act shown to the player live AND
 * once at the next login, with the reason and the time; product track, a browser adaptation -- no original): the page's
 * side. A successful login's `messages` go to the account service's `modMessages` hook, once, the screens' reply unchanged;
 * the poll's `modMessages` are kept by `chatReplyOf` and handed on by `withModMessages`; a session a kick ended is read as
 * `kicked`; each message becomes the operator toast's say (`modMessageSay`: a negative id, never an operator say's). Names,
 * tickets and reasons invented; nothing leaves the process.
 */

const BASE = 'https://site.test';
const PW = 'invented-pw-mod';
const T = Date.UTC(2026, 10, 28, 16, 5);
const fetchOf = (http: number, body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body), { status: http })) as unknown as typeof fetch;

describe('MODERATION-CORE: the login carries its messages to the page once', () => {
  it('never confirms a deferred batch containing a message the client could not read', async () => {
    const calls: string[] = [];
    const service = fetchAccountService(BASE, async url => {
      calls.push(new URL(String(url)).pathname);
      return Response.json({ status: 0, ticket: 'tkt', messages: [
        { id: 3, kind: 'warn', at: T, until: null }, { id: 4, kind: 'unknown' },
      ] });
    }, undefined, undefined, { modMessages: () => true, deferMessages: true });
    expect(await service.login({ name: 'K', password: PW })).toEqual({ status: 0, ticket: 'tkt' });
    await Promise.resolve();
    expect(calls).toEqual(['/account/login']);
  });
  it('a success with messages hands them to the hook and answers the screens as before', async () => {
    const told: unknown[] = [];
    const service = fetchAccountService(BASE, fetchOf(200, { status: 0, ticket: 'tkt', messages: [{ id: 3, kind: 'warn', at: T, until: null, reason: 'invented' }, { bad: 1 }] }),
      undefined, undefined, { modMessages: (list) => told.push(list) });
    expect(await service.login({ name: 'Kilo', password: PW })).toEqual({ status: 0, ticket: 'tkt' });
    expect(told).toEqual([[{ id: 3, kind: 'warn', at: T, until: null, reason: 'invented' }]]);
  });

  it('a success without messages, or a failure carrying some, tells the hook nothing', async () => {
    const told: unknown[] = [];
    const hook = { modMessages: (list: unknown) => told.push(list) };
    await fetchAccountService(BASE, fetchOf(200, { status: 0, ticket: 'tkt' }), undefined, undefined, hook).login({ name: 'Kilo', password: PW });
    await fetchAccountService(BASE, fetchOf(200, { status: -978, messages: [{ id: 3, kind: 'warn', at: T, until: null }] }), undefined, undefined, hook).login({ name: 'Kilo', password: PW });
    expect(told).toEqual([]);
  });

  it('sessionEndedWhy: a 401 { reason: "kicked" } is kicked', async () => {
    expect(await fetchAccountService(BASE, fetchOf(401, { reason: 'kicked' })).sessionEndedWhy!('t')).toBe('kicked');
  });
});

describe('MODERATION-CORE: the poll carries its messages to the page once', () => {
  it('chatReplyOf keeps modMessages, read field by field', () => {
    expect(chatReplyOf({ lines: [], modMessages: [{ id: 4, kind: 'mute', at: T, until: null }, 'x'] })).toEqual({ lines: [], modMessages: [{ id: 4, kind: 'mute', at: T, until: null }] });
    expect(chatReplyOf({ lines: [] })).toEqual([]);
  });

  it('withModMessages hands each reply\'s messages on with its ticket and passes the reply on unchanged', async () => {
    const reply = { lines: [], modMessages: [{ id: 4, kind: 'kick' as const, at: T, until: null }] };
    const t: BriefingRoomTransport = { chatLines: async () => reply } as unknown as BriefingRoomTransport;
    const told: [unknown, string][] = [];
    const wrapped = withModMessages(t, (list, ticket) => told.push([list, ticket]));
    expect(await wrapped.chatLines!('tkt')).toBe(reply);
    expect(told).toEqual([[reply.modMessages, 'tkt']]);
  });

  it('modMessageSay: the toast\'s say -- a negative id, the warn accent, the words as text', () => {
    const m = { id: 9, kind: 'timeout' as const, at: T, until: T + 60_000 };
    const zone = (): null => null;
    expect(modMessageSay(m, zone, 'live')).toEqual({ kind: 'say', id: -18, severity: 1, text: moderationWords(m, zone), until: Number.MAX_SAFE_INTEGER });
  });

  it('the review\'s F2: the live copy and the sign-in copy are two says -- closing one never hides the other in the tab', () => {
    const m = { id: 9, kind: 'warn' as const, at: T, until: null };
    const zone = (): null => null;
    const live = modMessageSay(m, zone, 'live').id, login = modMessageSay(m, zone, 'login').id;
    expect([live, login]).toEqual([-18, -19]);
    expect(modMessageSay({ ...m, id: 10 }, zone, 'live').id).not.toBe(login);   // no id space overlaps another message's
  });
});
