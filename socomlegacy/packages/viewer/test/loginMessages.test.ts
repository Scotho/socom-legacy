import { expect, it, vi } from 'vitest';
import { MEDIUS_STATUS, type LobbyClient } from '@s2u/ui';
import { pageLoginService } from '../src/connectHost';
import { launchProfile, stageLaunchProfile } from '../src/launchProfile';
import { LoginPrivacy } from '../src/loginPrivacy';
import { savedPasswordStandIn } from '../src/personaHost';

it.each(['typed', 'remembered'])('delivers only the accepted CONNECT messages after a delayed %s login', async mode => {
  const told = vi.fn(() => true);
  const acknowledged: string[] = [];
  const deferred: boolean[] = [];
  const message = (id: number) => ({ id, kind: 'warn', at: 1_800_000_000_000, until: null });
  const success = (ticket: string, id: number) => Response.json({ status: 0, ticket, messages: [message(id)] });
  let answer!: (response: Response) => void;
  let retired!: () => void;
  const loggedOut = new Promise<void>(resolve => { retired = resolve; });
  const revoked: string[] = [];
  const service = pageLoginService('', { protocol: 'https:', host: 'example.test' }, false, async (url, init) => {
    const body = JSON.parse(String(init!.body));
    if (String(url).endsWith('/logout')) {
      revoked.push(body.ticket);
      retired();
      return Response.json({ status: 0 });
    }
    if (String(url).endsWith('/ack-messages')) {
      acknowledged.push(body.ticket);
      return Response.json({ status: 0 });
    }
    deferred.push(body.deferMessages);
    return body.name === 'North' ? new Promise<Response>(resolve => { answer = resolve; }) : success('current', 2);
  }, null, null, told);
  const lobby = { connectedTo: () => null, onReset: vi.fn(), close: vi.fn() };
  const gate = new LoginPrivacy(lobby as unknown as LobbyClient, service, { unavailable: vi.fn(), handoff: () => false },
    () => 'dlgnetconnect.rdr', vi.fn(), vi.fn());
  const password = mode === 'typed' ? 'typed' : savedPasswordStandIn(3);
  const query = { name: 'North', password };
  const old = service.login(query);
  gate.pending()!.continue();
  gate.navigating();
  const current = service.login({ name: 'West', password });
  answer(success('late', 1));
  await loggedOut;
  expect(revoked).toEqual(['late']);
  expect((await old).ticket).toBeUndefined();
  expect(told).not.toHaveBeenCalled();
  expect(acknowledged).toEqual([]);
  gate.pending()!.continue();
  expect(await current).toEqual({ status: 0, ticket: 'current' });
  expect(told).toHaveBeenCalledExactlyOnceWith([message(2)]);
  await Promise.resolve();
  expect(deferred).toEqual([true, true]);
  expect(acknowledged).toEqual(['current']);
  // Reusing a caller's values outside the guard must not associate it with a retired visit.
  const independent = pageLoginService('', { protocol: 'https:', host: 'example.test' }, false,
    async () => success('standalone', 3), null, null, told);
  await independent.login(query);
  expect(told).toHaveBeenLastCalledWith([message(3)]);
});
