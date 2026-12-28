// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FrontEndMachine, INVITE_GAME_PARAM, INVITE_PARAM, MEDIUS_STATUS, MENU_ROOT_DIALOG, UiCommandHost, type DialogDesign, type LobbyService, type ZAnimUiCommand,
} from '@s2u/ui';
import { overlayHtml } from '../src/console/render/overlay';
import { liveLaunch } from '../src/console/adapters/launch';
import { sampleAdapters } from '../src/console/sampleAdapters';
import { bootConsole } from '../src/console/app';
import { setSkipMenu } from '../src/console/skipMenu';
import { createSession, type ModernSession, type OnlineHandoff } from '../src/modern/session';
import { publishDisc } from '../src/modern/discStore';
import { pageLoginService } from '../src/connectHost';
import { savedPasswordStandIn } from '../src/personaHost';
import { stageLaunchProfile } from '../src/launchProfile';
import { releaseInviteAddress } from '../src/inviteAddressHold';
import { MENU_ADDRESS_MAX, MENU_ADDRESS_SLOT, rememberMenuAddress, wroteMenuAddress } from '../src/menuAddress';
import { connectMenuRoutes, type MenuRouter } from '../src/menuRoutes';
import { mountShell } from './console/shell';

/**
 * S2U-322 (LATER 3180; product track, a browser adaptation): "Skip menu stops working after its first use". The game's
 * menu router keeps the address on the menu it shows, so the page the player comes back to -- a reload, a new tab, the page
 * reopened -- stands at `/main/online/...`. The launcher read that as a link someone followed: the shortcut was off, the
 * session was signed out and LOGIN opened. The real session, hand-over and menu router over jsdom's window; the accounts
 * service and the disc's dialogs are made up.
 */
const ok = MEDIUS_STATUS.Success;
const CHAIN = ['dlgNetLogin.rdr', 'dlgNetAuthenticate.rdr', 'dlgNetServerSelect.rdr', 'dlgNetPlayerName.rdr', 'dlgNetConnect.rdr', 'dlgUsagePolicy.rdr', 'dlgWorldOfSOCOM.rdr'];
const DIALOGS = [MENU_ROOT_DIALOG, 'dlgIntroCinematic.rdr', 'dlgSecondCinematic.rdr', 'dlgMenu.rdr', 'dlgMPswitch.rdr', ...CHAIN, 'dlgMPBriefingRoom.rdr', 'dlgOptions_Menu.rdr'];
const design = (): DialogDesign => ({
  libraries: [], usesMemcard: false, font: null, fontLib: true, background: null,
  bindings: [{ kind: 'event', name: 'ONSTART', code: 0, state: 1, animation: 'menu_fade_up', argument: null }],
  controls: [], objects: [], scripts: [], models: [], dropped: [],
});
const cmd = (arg: string): ZAnimUiCommand =>
  ({ anim: 'a_script', sequence: 'main', nodeIndex: 0, node: null, opcodeByte: 0, fn: 'SwitchMenu', arg, loc: 0, bytes: new Uint8Array(0x10) });

let routers: MenuRouter[] = [];
const quiet = (): void => { for (const r of routers) r.stop(); routers = []; };

interface Launched {
  online: OnlineHandoff | undefined;
  logout: ReturnType<typeof vi.fn>;
  session: ModernSession;
  /** The path at the mount, and the first screen the router built. */
  at: string;
  first: string | undefined;
  router: MenuRouter;
  play(...dialogs: string[]): void;
}

const signedIn = async (session: ModernSession): Promise<void> => {
  await session.signIn({ name: 'North', password: 'x' });
  session.accept!();
};

/** One page load at the address as it stands: a sign-in on the launcher (`enter`), Deploy, and the game's router. */
async function load(o: { skip?: boolean; enter?: (s: ModernSession) => Promise<void> } = {}): Promise<Launched> {
  quiet();                                                             // the page before is gone
  const logout = vi.fn(async () => ({ status: ok }));
  const service: LobbyService = { login: async () => ({ status: ok, ticket: 'fixture-ticket' }), logout, register: async () => ({ status: ok }) };
  const session = createSession(service, { every: () => () => {} });
  await (o.enter ?? signedIn)(session);
  publishDisc(document, { state: 'ready', filename: 'test.iso' });
  const out = { logout, session } as unknown as Launched;
  const launch = liveLaunch(document, {
    session, base: '/', skipMenu: () => o.skip ?? true, sheets: [],
    image: () => ({ request: { kind: 'iso', file: new File([], 'test.iso') }, assets: {} as never }),
    overlay: async () => ({ mountPageOverlay: () => {} }),
    mount: (_search, _source, _doc, opts) => {
      out.online = opts?.online;
      out.at = location.pathname;
      const host = new UiCommandHost();
      const m = new FrontEndMachine({ dialog: (n) => (DIALOGS.includes(n) ? design() : null), host });
      m.boot();
      let covered = !!opts?.online;
      out.router = connectMenuRoutes(m, { win: window, base: '/', directOnline: () => covered });
      routers.push(out.router);
      const run = (): void => { for (let i = 0; i < 12; i++) m.frame(1 / 60); };
      run();
      out.first = m.shell()?.currentName;
      out.play = (...dialogs) => { for (const d of dialogs) { host.dispatch(cmd(d)); run(); } covered = false; run(); };
      return { session: Promise.resolve({}) } as never;
    },
  });
  expect((await launch.run({ suspend() {}, resume() {}, takeDown() {} })).ok).toBe(true);
  return out;
}

/** The first launch from the plain address, taken to SOCOM II ONLINE and a briefing room, as a player leaves it. */
async function played(): Promise<void> {
  history.replaceState(null, '', '/');
  const t = await load();
  expect(t.online?.name).toBe('North');
  expect(t.first).toBe('dlgNetPlayerName.rdr');
  t.play('dlgNetConnect.rdr', 'dlgUsagePolicy.rdr', 'dlgWorldOfSOCOM.rdr');
  t.play('dlgMPBriefingRoom.rdr');
  expect(location.pathname).toMatch(/^\/main\/online\/.*room$/);
}
/** The address opened anew (a new tab, the page reopened): the path, no entry state. */
const reopened = (path = location.pathname + location.search): void => { quiet(); history.replaceState(null, '', path); };

const wentOnline = (t: Launched): void => {
  expect(t.online?.name).toBe('North');
  expect(t.logout).not.toHaveBeenCalled();
  expect(t.first).toBe('dlgNetPlayerName.rdr');
};
const asALink = (t: Launched): void => {
  expect(t.online).toBeUndefined();
  expect(t.logout).toHaveBeenCalledExactlyOnceWith('fixture-ticket');
};

beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  quiet();
  releaseInviteAddress();
  publishDisc(document, { state: 'empty', filename: null });
  stageLaunchProfile(null);
  localStorage.clear();
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('Skip menu after its first use: the address this page left is not a link', () => {
  it('a reload goes online again, and so does the one after it', async () => {
    await played();
    for (let i = 0; i < 2; i++) {
      const t = await load();
      wentOnline(t);
      expect(t.at).toBe('/main/online');
      t.play('dlgNetConnect.rdr', 'dlgUsagePolicy.rdr', 'dlgWorldOfSOCOM.rdr');
    }
  });

  it('a new tab, or the page closed and reopened, at the address left behind goes online', async () => {
    await played();
    reopened();
    wentOnline(await load());
  });

  it('an earlier address of the same visit, opened again, goes online (the browser offers any of them)', async () => {
    await played();
    reopened('/main/online');
    wentOnline(await load());
  });

  it('a reload while the game is still loading goes online: the hand-over\'s own address', async () => {
    history.replaceState(null, '', '/');
    await load();
    expect(location.pathname).toBe('/main/online');
    wentOnline(await load());
    reopened();
    wentOnline(await load());
  });

  it('the main menu\'s address left behind (TRIANGLE out of ONLINE) goes online too', async () => {
    await played();
    routers.at(-1)!.stop();
    const t = await load();
    t.play('dlgMenu.rdr');
    expect(location.pathname).toBe('/main');
    wentOnline(await load());
    reopened('/main');
    wentOnline(await load());
  });

  it('the setting turned on after a visit with it off: the address that visit left goes online', async () => {
    history.replaceState(null, '', '/');
    const t = await load({ skip: false });
    t.play('dlgMenu.rdr', 'dlgOptions_Menu.rdr');
    expect(location.pathname).toBe('/main/d/dlgOptions_Menu');
    wentOnline(await load());
  });

  it('Back after a reload still walks the entries behind it, never past them', async () => {
    await played();
    const depth = (history.state as { s2uMenuRoute: { depth: number } }).s2uMenuRoute.depth;
    expect(depth).toBeGreaterThan(0);
    const t = await load();
    expect(t.router.depth).toBe(depth);
  });

  it('the launch screen says ONLINE at the address left behind, and LOGIN to a player signed out', async () => {
    await played();
    quiet();
    setSkipMenu(true);
    mountShell(document);
    const A = sampleAdapters();
    const page = bootConsole(document, window, A, { keymap: false });
    page.ctl.S.rooms.selected = null;
    page.ctl.S.overlay = 'launch';
    expect(overlayHtml(page.ctl.S, A)).toContain('Opening the online main menu with your selected profile.');
    const out = { ...A, session: { ...A.session, signedIn: () => false } };
    expect(overlayHtml(page.ctl.S, out)).toContain('The game opens at its own LOGIN screen.');
    page.dispose();
  });
});

const inviteAddress = `/main/online?${INVITE_PARAM}=7&${INVITE_GAME_PARAM}=Alpha`;
describe('what must not change', () => {
  it('a followed menu link wins over the shortcut, at each reload until the menus move on', async () => {
    history.replaceState(null, '', '/main/d/dlgOptions_Menu');
    let t = await load();
    asALink(t);
    expect(t.first).toBe('dlgOptions_Menu.rdr');
    t = await load();
    asALink(t);
    expect(t.first).toBe('dlgOptions_Menu.rdr');
    reopened();
    asALink(await load());
  });

  it('a link opened from another site wins even at a place this browser left, and the hand-over\'s own reload still does not read as one', async () => {
    const referrer = vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://forum.example/thread');
    await played();
    const left = location.pathname;
    for (const path of [left, '/main/online']) {
      reopened(path);
      asALink(await load());
    }
    history.replaceState(null, '', '/');
    await load();
    wentOnline(await load());
    referrer.mockReturnValue(`${location.origin}/leaderboard`);          // our own pages are not another site
    reopened(left);
    wentOnline(await load());
  });

  it('a page whose storage refuses still tells a reload from a link', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('refused', 'SecurityError'); });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await played();
    wentOnline(await load());
    reopened('/main/d/dlgOptions_Menu');
    asALink(await load());
  });

  it('a followed menu link wins after a visit that went elsewhere', async () => {
    await played();
    reopened('/main/d/dlgOptions_Menu');
    const t = await load();
    asALink(t);
    expect(t.first).toBe('dlgOptions_Menu.rdr');
  });

  it.each([
    '/online/lobby/TOwttYxGFFw', inviteAddress, '/?menuflow=dlgMenu.rdr', '/main/online?menuflow',
  ])('an explicit destination wins after a visit, in a new tab and at a reload: %s', async (address) => {
    await played();
    reopened(address);
    const t = await load();
    asALink(t);
    expect(location.pathname + location.search).toContain(address.startsWith('/?') ? 'menuflow=dlgMenu.rdr' : address);
    asALink(await load());
  });

  it('a lobby link\'s id is never remembered', async () => {
    reopened('/online/lobby/TOwttYxGFFw');
    await load();
    expect(JSON.stringify({ ...localStorage })).not.toContain('TOwttYxGFFw');
  });

  it('signed out at the address left behind: LOGIN, whatever menu it names', async () => {
    await played();
    for (const path of [location.pathname, '/main/online']) {
      reopened(path);
      const t = await load({ enter: async () => {} });
      expect(t.online).toBeUndefined();
      expect(t.at).toBe('/main/online');
      expect(t.first).toBe('dlgNetLogin.rdr');
    }
  });

  it('with the setting off every launch signs out and the address is kept, as before', async () => {
    history.replaceState(null, '', '/');
    let t = await load({ skip: false });
    asALink(t);
    expect(t.at).toBe('/');
    t.play('dlgMenu.rdr', 'dlgOptions_Menu.rdr');
    t = await load({ skip: false });
    asALink(t);
    expect(t.first).toBe('dlgOptions_Menu.rdr');
  });

  it.each([401, 403])('a banned or expired session is still refused at the address left behind (HTTP %s), and logged out', async (status) => {
    await played();
    const t = await load();
    expect(t.online, 'handed over, and central asked').toBeDefined();
    const confirm = vi.fn(async () => ({ status } as Response));
    const svc = pageLoginService('', { protocol: 'https:', host: 'example.test' }, false, confirm, null, null, undefined, t.online);
    expect(await svc.login({ name: 'North', password: savedPasswordStandIn(1) })).toEqual({ status: MEDIUS_STATUS.Fail });
    expect(confirm).toHaveBeenCalledOnce();
    expect(t.logout).toHaveBeenCalledExactlyOnceWith('fixture-ticket');
  });

  it('an agreement still pending is not signed in: no shortcut', async () => {
    await played();
    const t = await load({ enter: async (s) => { await s.signIn({ name: 'North', password: 'x' }); } });
    expect(t.online).toBeUndefined();
  });

  it('nothing of the account or its ticket is in the address, the entry, the storage or a log', async () => {
    const said: unknown[] = [];
    for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, k).mockImplementation((...a) => { said.push(a); });
    await played();
    await load();
    const all = JSON.stringify([location.href, history.state, { ...localStorage }, { ...sessionStorage }, said]);
    expect(all).not.toContain('fixture-ticket');
    expect(all).not.toContain('North');
  });
});

describe('the places kept (menuAddress)', () => {
  it('the last ones only, the newest first, each once, a screen on the way to one with it; the base is none', () => {
    for (let i = 0; i < MENU_ADDRESS_MAX + 2; i++) rememberMenuAddress(window, ['main', 'd', `dlg${i}`]);
    rememberMenuAddress(window, ['main', 'd', 'dlg5']);
    rememberMenuAddress(window, []);
    const kept = JSON.parse(localStorage.getItem(MENU_ADDRESS_SLOT)!) as string[];
    expect(kept).toHaveLength(MENU_ADDRESS_MAX);
    expect(kept[0]).toBe('main/d/dlg5');
    expect(new Set(kept).size).toBe(kept.length);
    expect(wroteMenuAddress(window, ['main', 'd', 'dlg0'])).toBe(false);
    expect(wroteMenuAddress(window, ['main'])).toBe(true);
    expect(wroteMenuAddress(window, ['main', 'd', 'dlg'])).toBe(false);
    expect(wroteMenuAddress(window, [])).toBe(false);
  });

  it.each(['not json', '{"a":1}', '[1,null]'])('anything else found under the key reads as none: %s', (raw) => {
    localStorage.setItem(MENU_ADDRESS_SLOT, raw);
    expect(wroteMenuAddress(window, ['main', 'online'])).toBe(false);
    rememberMenuAddress(window, ['main', 'online']);
    expect(wroteMenuAddress(window, ['main', 'online'])).toBe(true);
  });
});
