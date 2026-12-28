// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { MEDIUS_STATUS, UiCommandHost, UiVarManager, ValveStore, type LobbyService } from '@s2u/ui';
import { liveLaunch } from '../src/console/adapters/launch';
import { createSession, type OnlineHandoff } from '../src/modern/session';
import { publishDisc } from '../src/modern/discStore';
import { stageLaunchProfile } from '../src/launchProfile';
import { connectLobby, pageLoginService } from '../src/connectHost';
import { LoginPrivacy } from '../src/loginPrivacy';
import { savedPasswordStandIn } from '../src/personaHost';

const ok = MEDIUS_STATUS.Success;
const INCLUDE = 'include' as const;
const form = { name: 'North', password: savedPasswordStandIn(1) };
function make() {
  const logout = vi.fn(async () => ({ status: ok }));
  const login = vi.fn(async () => ({ status: ok, ticket: 'fixture' }));
  const service: LobbyService = { login, logout, register: async () => ({ status: ok }) };
  const session = createSession(service);
  return { session, logout, login };
}
async function deploy(path = '/', skip = true, accepted = true, failed = false) {
  const t = make();
  await t.session.signIn({ name: 'North', password: 'x', remember: false });
  if (accepted) t.session.accept!();
  history.replaceState(null, '', path);
  publishDisc(document, { state: 'ready', filename: 'test.iso' });
  let online: OnlineHandoff | undefined;
  const launch = liveLaunch(document, {
    session: t.session, base: '/', skipMenu: () => skip, sheets: [],
    image: () => ({ request: { kind: 'iso', file: new File([], 'test.iso') }, assets: {} as never }),
    overlay: async () => ({ mountPageOverlay: () => {} }),
    mount: (_search, _source, _doc, opts) => {
      online = opts?.online;
      return failed ? null : { session: Promise.resolve({}) } as never;
    },
  });
  const result = await launch.run({ suspend() {}, resume() {}, takeDown() {} });
  return { ...t, online, result };
}
it.each(['accepted', 'cancelled', 'refused', 'no toast'])('delivers private notices only through the verified Skip Menus session (%s)', async mode => {
  const notice = { id: 51, kind: 'warn' as const, at: 1_800_000_000_000, until: null };
  const service: LobbyService = {
    login: async () => ({ status: ok, ticket: 'fixture' }),
    logout: async () => ({ status: ok }), register: async () => ({ status: ok }),
  };
  const session = createSession(service, { told: () => [notice, { ...notice, kind: 'password' }] });
  await session.signIn({ name: 'North', password: 'x' });
  session.accept!();
  const online = session.takeOnline!(session.account()!)!;
  expect(JSON.stringify(online)).not.toContain('warn');
  const events: unknown[] = [];
  const request: typeof fetch = async (url, init) => {
    if (String(url).endsWith('/ack-messages')) {
      events.push(['ack', JSON.parse(String(init?.body)), init?.credentials]);
    } else {
      events.push('check');
      if (mode === 'cancelled') online.cancel();
    }
    return new Response(null, { status: mode === 'refused' ? 401 : 204 });
  };
  const svc = pageLoginService('', { protocol: 'https:', host: 'example.test' }, false, request, null, null, list => {
    events.push(list);
    return mode !== 'no toast';
  }, online);
  const result = await svc.login(form);
  await Promise.resolve();
  const accepted = mode === 'accepted' || mode === 'no toast';
  expect(result.status === ok).toBe(accepted);
  expect(events).toEqual(['check', ...(accepted ? [[notice]] : []),
    ...(mode === 'accepted' ? [['ack', { ticket: 'fixture' }, 'omit']] : [])]);
});

it.each(['handoff', 'disconnect', 'reconnect', 'disconnect before accept', 'classic'])('releases notices only after the receiving lobby accepts its ticket (%s)', async mode => {
  const warning = { id: 21, kind: 'warn' as const, at: 1_800_000_000_000, until: null };
  const launcher = createSession({
    login: async () => ({ status: ok, ticket: 'transfer' }), register: async () => ({ status: ok }),
  }, { told: () => [warning] });
  const classic = mode === 'classic';
  if (!classic) {
    await launcher.signIn({ name: 'North', password: 'x' });
    launcher.accept!();
  }
  const online = classic ? undefined : launcher.takeOnline!(launcher.account()!)!;
  let release!: () => void;
  const verifying = new Promise<void>(resolve => { release = resolve; });
  const displayed: unknown[] = [], acknowledged: string[] = [], retired: string[] = [];
  const request: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/online-handoff')) {
      await verifying;
      return new Response(null, { status: 204 });
    }
    if (path === '/account/login') return Response.json({ status: ok, ticket: 'classic', messages: [warning] });
    const { ticket } = JSON.parse(String(init?.body));
    if (path === '/account/logout') retired.push(ticket);
    if (path === '/account/ack-messages') acknowledged.push(ticket);
    return Response.json({ status: ok });
  };
  const service = pageLoginService('', { protocol: 'https:', host: 'example.test' }, false, request, null, null, list => {
    displayed.push([lobby.ticket(), list]);
    return true;
  }, online);
  const valves = new ValveStore(), dialog = () => 'dlgnetconnect.rdr';
  const { lobby } = connectLobby(new UiCommandHost(), {
    valves: () => valves, uiVars: new UiVarManager(), service, event: () => {}, dialog,
  });
  if (mode === 'disconnect before accept') {
    const login = service.login.bind(service);
    service.login = q => {
      const response = login(q);
      // Disconnect after the service returns its ticket, before LobbyClient's reply handler runs.
      void response.then(() => queueMicrotask(() => lobby.disconnect()));
      return response;
    };
  }
  const gate = new LoginPrivacy(lobby, service, { handoff: () => !!online?.pending(), unavailable: vi.fn() },
    dialog, vi.fn(), vi.fn());
  try {
    lobby.connect('', 0);
    lobby.step();
    await Promise.resolve();
    lobby.login(form.name, classic ? 'typed' : form.password);
    lobby.step();
    if (classic) gate.pending()!.continue();
    const drop = mode === 'disconnect' || mode === 'reconnect';
    if (drop) lobby.disconnect();
    if (mode === 'reconnect') lobby.connect('', 0);
    release();
    await new Promise(resolve => setTimeout(resolve, 0));
    const ticket = classic ? 'classic' : 'transfer';
    const accepted = mode === 'handoff' || classic;
    expect(displayed).toEqual(accepted ? [[ticket, [warning]]] : []);
    expect(acknowledged).toEqual(accepted ? [ticket] : []);
    expect(retired).toEqual(accepted ? [] : ['transfer']);
    expect(lobby.ticket()).toBe(accepted ? ticket : null);
  } finally { lobby.close(); }
});

const bridge = (online: OnlineHandoff, request: typeof fetch) =>
  pageLoginService('', { protocol: 'https:', host: 'example.test' }, false, request, null, null, undefined, online);

afterEach(() => {
  publishDisc(document, { state: 'empty', filename: null });
  stageLaunchProfile(null);
  localStorage.clear();                                               // S2U-322: the places a visit left are a visit's
  history.replaceState(null, '', '/');
});
describe('Skip menu hands a live launcher session to ONLINE once', () => {
  it.each([401, 403, 409, 500, 200])('refuses an expired or unconfirmed transfer without fallback (HTTP %s)', async status => {
    const t = await deploy();
    const confirm = vi.fn(async () => ({ status } as Response));
    const svc = bridge(t.online!, confirm);
    expect(await svc.login(form)).toEqual({ status: MEDIUS_STATUS.Fail });
    expect(confirm).toHaveBeenCalledOnce();
    expect(t.logout).toHaveBeenCalledExactlyOnceWith('fixture');
  });
  it('confirms the launcher identity at central, with the name and no more, even without a remembered password', async () => {
    const t = await deploy('/console');
    const confirm = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    expect(await bridge(t.online!, confirm).login(form)).toMatchObject({ status: ok, ticket: 'fixture' });
    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0]![1]).toMatchObject({ method: 'POST', body: JSON.stringify({ name: 'North' }),
      headers: { authorization: 'Bearer fixture' } });
  });
  it('releases the ticket when confirmation cannot reach the same origin', async () => {
    const t = await deploy();
    const confirm = vi.fn(async () => { throw new TypeError('Network error'); });
    expect(await bridge(t.online!, confirm).login(form)).toEqual({ status: MEDIUS_STATUS.Fail });
    expect(confirm).toHaveBeenCalledOnce();
    expect(t.logout).toHaveBeenCalledExactlyOnceWith('fixture');
  });
  it('cancels an in-flight confirmation on page close without returning a late ticket', async () => {
    const t = await deploy();
    const svc = bridge(t.online!, async () => ({ status: 204 } as Response));
    const answer = svc.login(form);
    t.online!.cancel();
    expect((await answer).ticket).toBeUndefined();
    expect(t.logout).toHaveBeenCalledExactlyOnceWith('fixture');
  });
  it('does not resume or fall back to a saved password for another player', async () => {
    const t = await deploy();
    const fetch = vi.fn();
    expect((await bridge(t.online!, fetch).login({ ...form, name: 'South' })).ticket).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    expect(t.logout).toHaveBeenCalledExactlyOnceWith('fixture');
  });
  it('leaves links, manual starts and a pending agreement alone', async () => {
    for (const [path, skip, accepted] of [['/main/online', true, true], ['/online/lobby/TOwttYxGFFw', true, true], ['/?menuflow=dlgMenu.rdr', true, true], ['/', false, true], ['/', true, false]] as const) {
      const t = await deploy(path, skip, accepted);
      expect(t.online).toBeUndefined();
      expect(t.logout).toHaveBeenCalledOnce();
    }
  });
  it('ends the unconsumed login on failed mount', async () => {
    const t = await deploy('/', true, true, true);
    expect(t.result.ok).toBe(false);
    expect(t.logout).toHaveBeenCalledExactlyOnceWith('fixture');
  });
});
