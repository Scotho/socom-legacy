// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FrontEndMachine, MEDIUS_STATUS, UiCommandHost, type LobbyClient, type LobbyService } from '@s2u/ui';
import { answerInvites, guardInviteLogin, type InviteChannel, type InviteChannelOpen } from '../src/inviteHost';
import { LoginPrivacy } from '../src/loginPrivacy';
import { savedPasswordStandIn } from '../src/personaHost';
import { MENU_ROUTE_STATE_KEY, MenuRouter } from '../src/menuRoutes';
import { agreementDigest, PRIVACY_SEEN_KEY, privacyNotice } from '../src/console/adapters/session';

const form = 'dlgNetPlayerName.rdr';
const connect = 'dlgNetConnect.rdr';
const server = { host: 'server.test', port: 10075 };
const profile = { name: 'North', password: 'typed' };

function setup(invite = false, open?: InviteChannelOpen) {
  const sent = vi.fn(async (): Promise<{ status: number; ticket?: string }> => ({ status: 0 }));
  const logout = vi.fn(async () => ({ status: 0 }));
  let reply!: () => void;
  const wait = vi.fn(() => new Promise<void>(resolve => { reply = resolve; }));
  let gate: LoginPrivacy;
  const service: LobbyService = guardInviteLogin({ login: sent, register: sent, logout }, invite ? {
    link: { mediusWorldId: 7, game: 'friday', universe: 'SOCOM' }, id: 'tab', wait,
    open: open ?? (() => ({ onmessage: null, postMessage: () => {}, close: () => {} })),
    pending: () => true, consumed: () => {}, href: () => '', copy: async () => true,
  } : null, vi.fn(), query => gate.admitted(query));
  const lobby = { onReset: vi.fn(), close: vi.fn(), connect: vi.fn(() => true), connectedTo: () => server };
  const switchMenu = vi.fn(), reveal = vi.fn(), dialog = vi.fn(() => connect.toLowerCase()), handoff = vi.fn(() => false);
  gate = new LoginPrivacy(lobby as unknown as LobbyClient, service, { unavailable: vi.fn(), handoff }, dialog, switchMenu, reveal);
  const machine = new FrontEndMachine({ dialog: () => null, host: new UiCommandHost() });
  const router = new MenuRouter(machine, { win: window, navigating: () => gate.navigating() });
  router.start();
  router.current = [form, connect];
  router.depth = 1;
  router.trail = [[form], [form, connect]];
  // The browser accepts Back now. The next animation frame has not switched the game dialog yet.
  const back = () => window.dispatchEvent(new PopStateEvent('popstate', {
    state: { [MENU_ROUTE_STATE_KEY]: { depth: 0, trail: router.trail } },
  }));
  after.push(() => router.stop());
  return { gate, service, sent, logout, back, lobby, switchMenu, reveal, dialog, handoff, wait, reply: () => reply() };
}
const after: (() => void)[] = [];
afterEach(() => { after.splice(0).forEach(stop => stop()); localStorage.clear(); window.history.replaceState(null, '', '/'); });

describe('classic CONNECT with an unregistered player name', () => {
  const missing = { status: MEDIUS_STATUS.AccountNotFound };

  it('offers only the name after approval and ends CONNECT instead of offering password registration', async () => {
    const { gate, service, sent, lobby, switchMenu, reveal } = setup();
    const offer = vi.fn(() => true);
    gate.setMissingNameHandler(offer);
    sent.mockResolvedValueOnce(missing);
    const result = service.login(profile);
    expect(offer).not.toHaveBeenCalled();
    gate.pending()!.continue();
    expect(await result).toEqual({ status: MEDIUS_STATUS.Fail });
    expect(sent).toHaveBeenCalledOnce();
    expect(offer).toHaveBeenCalledExactlyOnceWith(profile.name);
    expect(reveal).toHaveBeenCalledOnce();
    expect(lobby.close).toHaveBeenCalledOnce();
    expect(lobby.connect).toHaveBeenCalledExactlyOnceWith(server.host, server.port);
    expect(switchMenu).toHaveBeenCalledExactlyOnceWith(form);
  });

  it('leaves the original reply intact when the browser declines or detaches', async () => {
    const { gate, service, sent, lobby } = setup();
    const offer = vi.fn(() => false);
    gate.setMissingNameHandler(offer);
    sent.mockResolvedValue(missing);
    for (const detach of [false, true]) {
      const result = service.login(profile);
      gate.pending()!.continue();
      if (detach) gate.setMissingNameHandler();
      expect(await result).toEqual(missing);
    }
    expect(offer).toHaveBeenCalledOnce();
    expect(lobby.close).not.toHaveBeenCalled();
  });

  it('excludes saved masks, launcher handoffs, registration, other outcomes and transport errors', async () => {
    const { gate, service, sent, lobby, handoff } = setup();
    const offer = vi.fn(() => true);
    gate.setMissingNameHandler(offer);
    sent.mockResolvedValue(missing);
    const saved = service.login({ ...profile, password: savedPasswordStandIn(4) });
    gate.pending()!.continue();
    expect(await saved).toEqual(missing);
    const registration = service.register(profile);
    gate.pending()!.continue();
    expect(await registration).toEqual(missing);
    handoff.mockReturnValueOnce(true);
    expect(await service.login(profile)).toEqual(missing);
    for (const reply of [{ status: 0, ticket: 'ok' }, { status: MEDIUS_STATUS.InvalidPassword }, { ...missing, ticket: 'unexpected' }]) {
      sent.mockResolvedValueOnce(reply);
      const result = service.login(profile);
      gate.pending()!.continue();
      expect(await result).toEqual(reply);
    }
    sent.mockRejectedValueOnce(new Error('offline'));
    const error = service.login(profile);
    gate.pending()!.continue();
    await expect(error).rejects.toThrow('offline');
    expect(offer).not.toHaveBeenCalled();
    expect(lobby.close).not.toHaveBeenCalled();
  });

  it.each(['Back', 'another login', 'leaving CONNECT'])('ignores an unknown name received after %s', async reason => {
    const { gate, service, sent, back, dialog, switchMenu } = setup();
    const offer = vi.fn(() => true);
    gate.setMissingNameHandler(offer);
    let reply!: () => void;
    sent.mockImplementationOnce(() => new Promise(resolve => { reply = () => resolve(missing); }));
    const result = service.login(profile);
    gate.pending()!.continue();
    if (reason === 'Back') back();
    if (reason === 'leaving CONNECT') dialog.mockReturnValue(form.toLowerCase());
    const replacement = reason === 'another login' ? service.login({ ...profile, name: 'West' }) : null;
    reply();
    await result;
    if (replacement) {
      expect(gate.pending()?.name).toBe('West');
      gate.pending()!.continue();
      expect((await replacement).status).toBe(0);
    }
    expect(offer).not.toHaveBeenCalled();
    expect(switchMenu).not.toHaveBeenCalled();
  });
});

describe('classic CONNECT on an accepted browser Back', () => {
  it('a matching receipt delivered after popstate cannot release a login before the next game frame', async () => {
    const { gate, service, back, sent, lobby, switchMenu } = setup();
    localStorage.setItem(PRIVACY_SEEN_KEY, JSON.stringify({ 'server.test:10075:North': agreementDigest('Current') }));
    const result = service.login(profile);
    const visit = gate.pending()!;
    let reply!: () => void;
    const read = privacyNotice(visit.name, server, { policy: () => new Promise(resolve => {
      reply = () => resolve([{ status: 0, policy: 'Current', endOfText: true }]);
    }) });
    back();
    reply();
    expect(await read).toBeUndefined();
    visit.continue();
    await result;
    expect(sent).not.toHaveBeenCalled();
    expect(lobby.close).toHaveBeenCalledOnce();
    expect(switchMenu).not.toHaveBeenCalled();
  });

  it('retires only the late ticket if Back follows dispatch and a new login starts', async () => {
    const { gate, service, back, sent, logout } = setup();
    let answer!: () => void;
    sent.mockImplementationOnce(() => new Promise(resolve => {
      answer = () => resolve({ status: 0, ticket: 'earlier' });
    }));
    const first = service.login(profile);
    gate.pending()!.continue();
    expect(sent).toHaveBeenCalledOnce();
    back();
    const replacement = service.login({ ...profile, name: 'West' });
    const second = gate.pending()!;
    answer();
    const stale = await first;
    expect(logout).toHaveBeenCalledExactlyOnceWith('earlier');
    expect(stale.ticket).toBeUndefined();
    expect(stale.status).not.toBe(0);
    expect(gate.pending()).toBe(second);
    second.continue();
    expect((await replacement).status).toBe(0);
  });

  for (const op of ['login', 'register'] as const) it.each([false, true])('rechecks ' + op + ' after the invite wait (Back %s)', async leave => {
    const { gate, service, back, sent, wait, reply } = setup(true);
    const result = service[op](profile);
    gate.pending()!.continue();
    expect(wait).toHaveBeenCalledOnce();
    if (leave) back();
    reply();
    await result;
    expect(sent).toHaveBeenCalledTimes(leave ? 0 : 1);
  });

  it.each(['login', 'register'] as const)('does not offer another tab the room after Back during %s', async op => {
    // Deliver the free tab's held reply now. Back arrives before the ping window closes.
    const tabs = new Set<InviteChannel>();
    const open = () => {
      const tab: InviteChannel = {
        onmessage: null, close: () => tabs.delete(tab),
        postMessage(data) { for (const other of tabs) if (other !== tab) other.onmessage?.({ data }); },
      };
      tabs.add(tab);
      return tab;
    };
    const holds = vi.fn(() => true), take = vi.fn();
    const other = answerInvites({ open, id: 'other', holds, busy: () => null, take });
    after.push(other.close);
    const { gate, service, back, sent, wait, reply } = setup(true, open);
    const result = service[op](profile);
    gate.pending()!.continue();
    expect(holds).toHaveBeenCalledOnce();
    back();
    reply();
    await result;
    expect(take).not.toHaveBeenCalled();
    expect(wait).toHaveBeenCalledOnce();
    expect(sent).not.toHaveBeenCalled();
    expect(tabs.size).toBe(1);
  });
});
