// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { MatchAssets, MatchLoader, MatchMountOptions, MountedMatch } from '../src/matchMount';
import type { NetClient } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import { bindMatchHudLayout, lightweightMatchLoader, lightweightMatchWanted, LIGHTWEIGHT_MATCH_KEY, type LightweightMatchReport } from '../src/xboxPrototype/matchLoader';
import { defaultHudPreferences, writeHudPreferences } from '../src/hudPreferences';
import { MATCH_ABORT_DIALOG_ID } from '../src/matchAbort';
import { rawPrototype } from '../src/xboxPrototype/raw';

vi.mock('../src/xboxPrototype/raw', () => ({ rawPrototype: vi.fn() }));

it('owns the saved layout only for the lifetime of a lightweight match', () => {
  const before = { ...defaultHudPreferences(), groups: { compass: { s: 1.5, x: 1, y: 0 } } };
  const customize = vi.fn();
  writeHudPreferences(before);
  let stop: (() => void) | undefined;
  try {
    stop = bindMatchHudLayout({ customize });
    expect(customize).toHaveBeenCalledWith(before);
    const after = { ...before, enabled: true, percent: 130 };
    writeHudPreferences(after);
    expect(customize).toHaveBeenLastCalledWith(after);
    stop();
    writeHudPreferences(defaultHudPreferences());
    expect(customize).toHaveBeenCalledTimes(2);
  } finally {
    stop?.(); writeHudPreferences(defaultHudPreferences());
  }
});

/**
 * The lightweight match's loader (a browser adaptation, opt-in; `../src/xboxPrototype/matchLoader`): what it hands on to
 * the page's own loader, and what a mount does with the lobby's client BEFORE the lightweight runtime exists -- the
 * part a unit test can hold without a WebGL2 context. The mounted runtime is the rendered runs' evidence.
 */
const flush = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function inner(): MatchLoader & { calls: string[]; settle(assets: MatchAssets | null): void } {
  const calls: string[] = [];
  let settle = (_a: MatchAssets | null): void => {};
  const loading = new Promise<MatchAssets | null>((resolve) => { settle = resolve; });
  return {
    calls, settle,
    load: (mission) => { calls.push(`load:${mission}`); return loading; },
    prepare: (mission) => { calls.push(`prepare:${mission}`); return Promise.resolve(); },
    holds: () => 'prepared',
    dropPrepared: () => { calls.push('dropPrepared'); },
    reseat: () => { calls.push('reseat'); },
    mount: () => { throw new Error('the production mount must not be reached'); },
    dispose: () => { calls.push('dispose'); },
  };
}

function client(state: NetClient['state'] = 'open') {
  const listeners = new Set<(event: ServerEvent) => void>();
  const made = {
    url: 'ws://127.0.0.1:1/ws', state, close: vi.fn(() => { made.state = 'closed'; }),
    on: (listener: (event: ServerEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    listeners,
  };
  return made;
}

/** The fake as the loader takes it: only `url`, `state`, `on` and `close` are read before the runtime exists. */
const net = (c: ReturnType<typeof client>): NetClient => c as unknown as NetClient;
const options = (c: ReturnType<typeof client>): Omit<MatchMountOptions, 'assets'> =>
  ({ client: net(c), events: [], handOff: { mission: 'MP2' } } as unknown as Omit<MatchMountOptions, 'assets'>);
const report = (): LightweightMatchReport | null =>
  (window as unknown as { __lightweightMatch?: () => LightweightMatchReport }).__lightweightMatch?.() ?? null;

describe('the lightweight match loader', () => {
  it('leaves loading to the page\'s own loader: a prepare is the decode alone, and nothing is ever held prepared', async () => {
    const page = inner(), loader = lightweightMatchLoader(page, document);
    void loader.load('MP2'); void loader.prepare('MP2');
    loader.dropPrepared(); loader.reseat(); loader.dispose();
    expect(page.calls).toEqual(['load:MP2', 'load:MP2', 'dropPrepared', 'reseat', 'dispose']);   // never the production prepare
    expect(loader.holds('MP2')).toBeNull();
  });

  it('a mount stands its own canvas and waits on the mission\'s decode, with the lobby\'s client listened to meanwhile', async () => {
    const page = inner(), c = client(), loader = lightweightMatchLoader(page, document);
    const mounted = loader.mount(document.body, options(c));
    expect(mounted.canvas.isConnected).toBe(true);
    expect([mounted.canvas.width, mounted.canvas.height]).toEqual([640, 448]);
    expect(page.calls).toEqual(['load:MP2']);
    expect(c.listeners.size).toBe(1);                              // the room's events kept for the adoption
    expect(report()).toMatchObject({ stage: 'loading', error: '', frames: 0 });
    expect(mounted.ended()).toBeNull(); expect(mounted.net()).toBeNull();
    mounted.close();
  });

  it('a release before the runtime exists hands the open client back unclosed and leaves nothing of the mount', async () => {
    const page = inner(), c = client(), loader = lightweightMatchLoader(page, document);
    const mounted = loader.mount(document.body, options(c));
    expect(mounted.release()).toBe(net(c));
    expect(c.close).not.toHaveBeenCalled();
    expect(c.listeners.size).toBe(0);
    expect(mounted.canvas.isConnected).toBe(false);
    expect(report()).toBeNull();
    expect(mounted.release()).toBeNull();                          // once
    page.settle(null); await flush();                              // the decode landing afterwards starts nothing
    expect(report()).toBeNull();
  });

  it('a release with the client no longer open closes it and gives none back; a close closes it', () => {
    const page = inner(), loader = lightweightMatchLoader(page, document);
    const lost = client('closed'), first = loader.mount(document.body, options(lost));
    expect(first.release()).toBeNull();
    expect(lost.close).toHaveBeenCalledTimes(1);
    const open = client(), second = loader.mount(document.body, options(open));
    second.close();
    expect(open.close).toHaveBeenCalledTimes(1);
    expect(second.canvas.isConnected).toBe(false);
    second.close();                                                // once
    expect(open.close).toHaveBeenCalledTimes(1);
  });

  it('a mission that decoded nothing fails the mount where it stands: said, never thrown at the page, the client left for the lobby', async () => {
    const page = inner(), c = client(), loader = lightweightMatchLoader(page, document);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const mounted = loader.mount(document.body, options(c));
      page.settle(null); await flush();
      expect(report()).toMatchObject({ stage: 'failed', frames: 0 });
      expect(report()!.error).toContain('did not decode');
      expect(c.close).not.toHaveBeenCalled();
      expect(mounted.release()).toBe(net(c));                           // the lobby still gets its client back
    } finally { said.mockRestore(); }
  });
});

describe('HS-178: a player who comes back to the body the room kept goes on in the full match', () => {
  const welcome = (over: object = {}) => ({ type: 'welcome', id: 7, map: 'MP2', role: 'player', team: 'seal', ...over }) as unknown as ServerEvent;
  const resume = (id: number) => ({ type: 'resume', id }) as unknown as ServerEvent;
  const assets = { map: { body: { parts: [] } }, clips: { clips: [{}] } } as unknown as MatchAssets;
  /** The page's own loader with its full match a stand-in; `seat` is the client's own, as its welcome left it. */
  function rig(events: ServerEvent[], seat: { id: number; role: string } = { id: 7, role: 'player' }) {
    const page = inner(), c = Object.assign(client(), seat, { sayBye: vi.fn() }), release = vi.fn();
    const full = { canvas: document.createElement('canvas'), net: vi.fn(() => 'the full page'), ended: vi.fn(() => 42), lobbyLine: vi.fn(), release: vi.fn(() => net(c)), close: vi.fn() };
    const mount = vi.fn((_target: HTMLElement, _o: Omit<MatchMountOptions, 'assets'>) => full as unknown as MountedMatch);
    page.mount = mount;
    const o = { ...options(c), events, audio: { game: {}, release } } as unknown as Omit<MatchMountOptions, 'assets'>;
    const mounted = lightweightMatchLoader(page, document).mount(document.body, o);
    const hears = (event: ServerEvent) => { for (const listener of [...c.listeners]) listener(event); };
    /** The full match has the seat: once, on the same open socket, with every event in the room's order and the audio unspent. */
    const handedOver = (all: ServerEvent[]) => {
      expect(mount).toHaveBeenCalledTimes(1);
      const [target, given] = mount.mock.calls[0]!;
      expect(target).toBe(document.body);
      expect(given.client).toBe(net(c)); expect(given.handOff).toBe(o.handOff); expect(given.audio).toBe(o.audio);
      expect(given.events).toHaveLength(all.length);
      all.forEach((event, i) => { expect(given.events[i]).toBe(event); });      // by reference: a copy loses its receipt stamp
      expect(c.close).not.toHaveBeenCalled(); expect(c.sayBye).not.toHaveBeenCalled(); expect(release).not.toHaveBeenCalled();
      expect(c.listeners.size).toBe(0);                                          // the Lite mount's ear is off it
      expect(document.querySelector('.s2u-lightweight-match')).toBeNull(); expect(report()).toBeNull();
      expect(mounted.canvas).toBe(full.canvas); expect(mounted.net()).toBe('the full page'); expect(mounted.ended()).toBe(42);
      mounted.lobbyLine({} as never); expect(full.lobbyLine).toHaveBeenCalledTimes(1);
      expect(mounted.release()).toBe(net(c)); expect(full.release).toHaveBeenCalledTimes(1);
      mounted.close(); expect(full.close).toHaveBeenCalledTimes(1);
    };
    return { page, c, mount, mounted, hears, handedOver, release };
  }
  const stillLite = (x: ReturnType<typeof rig>) => {
    expect(x.mount).not.toHaveBeenCalled();
    expect(document.querySelector('.s2u-lightweight-match')).not.toBeNull();
    x.mounted.close();
  };

  it('the kept events hold his own resume: the full match is mounted at once, and no Lite one', () => {
    const events = [welcome(), resume(7)], x = rig(events);
    x.handedOver(events);
    expect(x.page.calls).toEqual([]);
  });

  it('his resume comes while the Lite match loads: the full match takes over with it', async () => {
    const events = [welcome()], late = [{ type: 'spawn', id: 7 } as unknown as ServerEvent, resume(7)], x = rig(events);
    late.forEach(x.hears);
    x.page.settle(assets);
    await vi.waitFor(() => { expect(x.mount).toHaveBeenCalled(); });
    x.handedOver([...events, ...late]);
  });

  it('his resume comes while the Lite renderer is built: its renderer is let go first', async () => {
    const events = [welcome()], back = resume(7), x = rig(events), dispose = vi.fn(() => { expect(x.mount).not.toHaveBeenCalled(); });
    vi.mocked(rawPrototype).mockImplementation(async () => { x.hears(back); return { hud: null, dispose } as never; });
    x.page.settle(assets);
    await vi.waitFor(() => { expect(x.mount).toHaveBeenCalled(); }, { timeout: 20000 });
    expect(dispose).toHaveBeenCalledTimes(1);
    x.handedOver([...events, back]);
  }, 30000);

  it('a full match that will not mount ends the match as a failed load does, and is not tried again', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined), x = rig([welcome()]);
    try {
      x.mount.mockImplementation(() => { throw new Error('no full match'); });
      x.hears(resume(7)); x.page.settle(assets); await flush();
      expect(x.mount).toHaveBeenCalledTimes(1);
      expect(x.mounted.ended()).toBe(MATCH_ABORT_DIALOG_ID);
      expect(x.release).toHaveBeenCalledTimes(1);
      expect(x.c.close).not.toHaveBeenCalled();
      expect(x.mounted.release()).toBe(net(x.c));                                // the seat's client goes back to the lobby, open
      expect(x.mounted.release()).toBeNull();                                    // once
      x.mounted.close(); expect(x.c.close).not.toHaveBeenCalled();
      expect(x.release).toHaveBeenCalledTimes(1);
    } finally { said.mockRestore(); }
  });

  it('a full match that will not mount, closed: the client is closed once, never left holding the seat', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined), x = rig([welcome()]);
    try {
      x.mount.mockImplementation(() => { throw new Error('no full match'); });
      x.hears(resume(7)); x.page.settle(assets); await flush();
      x.mounted.close(); x.mounted.close();
      expect(x.c.close).toHaveBeenCalledTimes(1);
      expect(x.mounted.release()).toBeNull();
    } finally { said.mockRestore(); }
  });

  it("another player's resume changes nothing", () => { stillLite(rig([welcome(), resume(8)])); });
  it('a watcher, or a room on another map, is refused where it was', () => {
    stillLite(rig([welcome({ role: 'spectator' }), resume(7)], { id: 7, role: 'spectator' }));
    stillLite(rig([welcome({ map: 'MP9' }), resume(7)]));
  });
});

describe('the lightweight match\'s opt-in', () => {
  // XBOX-INTEGRATE: the saved key is read through the page's storage door (`read`), not the window's storage.
  // LW-DEFAULT: three states -- '1' the lightweight match, '0' the standard engine, anything else the class's default (off
  // for every class today); the address flag (1 or 0) wins over the key; only the Xbox class or pick enters it.
  const xbox = { deviceClass: 'xbox' as const, pick: false };
  const ask = (search: string, stored: string | null, on: { deviceClass: 'xbox' | 'standard'; pick: boolean } = xbox) =>
    lightweightMatchWanted({ location: { search } }, (key: string) => (key === LIGHTWEIGHT_MATCH_KEY ? stored : null), on);
  it("on the Xbox class: the saved '1' or the flag at 1 chooses it; '0', the flag at 0 or nothing (the default, off) does not", () => {
    expect(ask('', '1')).toBe(true);
    expect(ask('?lightweightmatch=1', null)).toBe(true);
    expect(ask('?lightweightmatch=1', '0')).toBe(true);
    expect(ask('', null)).toBe(false);
    expect(ask('', '')).toBe(false);
    expect(ask('', '0')).toBe(false);
    expect(ask('?lightweightmatch=0', '1')).toBe(false);
    expect(ask('?lightweightmatch', 'true')).toBe(false);
    expect(lightweightMatchWanted(undefined, () => null, xbox)).toBe(false);
  });
  it('off the Xbox class and pick nothing chooses it; the pick alone makes the page eligible', () => {
    expect(ask('?lightweightmatch=1', '1', { deviceClass: 'standard', pick: false })).toBe(false);
    expect(ask('', '1', { deviceClass: 'standard', pick: true })).toBe(true);
  });
  it('a storage that throws is the standard engine', () => {
    expect(lightweightMatchWanted({ location: { search: '' } }, () => { throw new Error('refused'); }, xbox)).toBe(false);
  });
});
