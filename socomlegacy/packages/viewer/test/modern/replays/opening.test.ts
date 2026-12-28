// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { liveReplays } from '../../../src/console/adapters/replays';
import { mountReplayPage } from '../../../src/console/render/replayPublic';
import { replayPageOf } from '../../../src/console/routes';
import type { ReplayEntry } from '../../../src/modern/replays/data';
import { linkedPlayer, openingPlayer, participantNames } from '../../../src/modern/replays/opening';
import type { ReplayStage, ReplayStageHandle } from '../../../src/modern/replays/stage';
import { REPLAY_WORLD_KEY, type ReplayWorldHost, type ReplayWorldSpectator } from '../../../src/modern/replays/worldHost';
import { worldStage } from '../../../src/modern/replays/worldStage';
import type { NetWalk } from '../../../src/net/client';
import { BodyFlag } from '../../../src/net/protocol';
import { ALPHA, BRAVO, body, fixtureBytes, header } from '../../replayFixture';
import { fakeSession } from '../lobbies/fixtures';

// BXR-3, browser adaptation. Both real viewer routes, a generated recording and the test room's host seam.
const entry: ReplayEntry = {
  id: '00000000000000a1', room: 'MP2/classic', map: 'MP2', rules: 'classic', startedAt: '2026-10-01T10:00:00Z',
  seconds: 20, players: [ALPHA, BRAVO, { name: 'Me', team: 'terrorist' }],
};
const profiles = [{ id: 3, name: 'Me' }, { id: 2, name: 'Bravo' }];
const me = { ...BRAVO, id: 3, name: 'Me' };
const bytes = fixtureBytes([
  { kind: 'header', header: header({ tickHz: 20 }) },
  { kind: 'players', tick: 100, players: [ALPHA, BRAVO, me] },
  { kind: 'snap', tick: 100, bodies: [body(1, 0), body(2, 1), body(3, 2)] },
  // The replay interpolator takes membership from the newer of the two surrounding snapshots.
  { kind: 'snap', tick: 102, bodies: [body(1, 0), body(2, 1), body(3, 2)] },
  { kind: 'event', tick: 199, event: { type: 'votes', count: 1 } },
  { kind: 'players', tick: 200, players: [ALPHA, BRAVO] },
  { kind: 'event', tick: 200, event: { type: 'votes', count: 2 } },
  { kind: 'snap', tick: 200, bodies: [body(1, 0), body(2, 1)] },
  { kind: 'players', tick: 300, players: [ALPHA, { ...BRAVO, name: 'Replacement' }] },
  { kind: 'snap', tick: 300, bodies: [body(1, 0), body(2, 1)] },
  { kind: 'end', tick: 500, reason: 'closed' },
]);
const cleanup: (() => void)[] = [];
afterEach(() => { for (const dispose of cleanup.splice(0)) dispose(); document.body.replaceChildren(); });

function setup() {
  document.body.innerHTML = '<div class="cx-app"><main id="stage"></main></div>';
  const session = fakeSession('signed-in');
  const set = vi.fn();
  let wall = 0;
  const world = worldStage({ document, now: () => wall, cameras: { get: () => null, set } });
  const frames: (() => void)[] = [];
  let h: ReplayStageHandle;
  const stage: ReplayStage = {
    open: async (e, ctx) => (h = await world.open(e, { ...ctx, base: 'https://match.test', fetch: ctx.fetch ?? (async () => new Response(bytes as BodyInit)) })),
  };
  const deps = { session, stage, frame: (fn: () => void) => { frames.push(fn); } };
  const host = async (accept: (id: number) => boolean = () => true, readyFirst = false) => {
    await vi.waitFor(() => expect(document.querySelector('.mur__frame')).toBeTruthy());
    const frame = document.querySelector('.mur__frame') as unknown as Record<symbol, ReplayWorldHost>;
    const host = frame[REPLAY_WORLD_KEY]!;
    const attach = () => {
      const net = host.client({ url: 'replay:', name: 'Replay', map: 'MP2', watch: true }, {} as NetWalk);
      let target: number | null = null;
      const spectator: ReplayWorldSpectator = {
        get mode() { return target === null ? 'free' : 'follow'; },
        remembered: 'free', get target() { return target; },
        key() { return false; },
        followBody(id) {
          if (!accept(id) || !net.bodies(0).some((b) => b.id === id && (b.flags & BodyFlag.Alive))) return false;
          target = id;
          return true;
        },
      };
      host.attached({ spectator });
      return net;
    };
    if (readyFirst) host.ready!();
    attach();
    await h.client.ready;
    return { h, attach, release: () => host.ready!() };
  };
  return { deps, host, set, frame: (ms = 0) => { wall += ms; for (const f of frames.splice(0)) f(); } };
}

describe('BXR-3 opening picture', () => {
  it('uses only verified participants, preserving server order after the active profile', () => {
    const guest = { id: 1, name: 'Alpha' };
    const row = { ...entry, profiles: [guest, ...profiles] };
    expect(participantNames(row, 'Me')).toEqual(['Me', 'Alpha', 'Bravo']);
    expect(participantNames(row, 'Stranger')).toEqual(['Alpha', 'Me', 'Bravo']);
    expect(participantNames({ ...entry, profiles: [guest] }, 'Me')).toEqual(['Alpha']);
    expect(participantNames(entry, 'Me')).toEqual(['Me']); // legacy authenticated mine=1
  });

  it('matches only unambiguous humans and skips absent, dead or spectating players before the fallback', () => {
    const names = ['Me', 'Bravo'];
    const roster = [me, ALPHA, BRAVO];
    expect(openingPlayer(roster, names, (id) => id !== 3)).toBe(2);
    expect(openingPlayer([{ ...me, bot: true }, ALPHA], names, () => true)).toBe(1);
    expect(openingPlayer([{ ...me, role: 'spectator' }, ALPHA], names, () => true)).toBe(1);
    expect(openingPlayer([...roster, { ...me, id: 4 }], names, () => true)).toBe(2);
    expect(openingPlayer([BRAVO, { ...ALPHA, id: 9 }, ALPHA], [], () => true)).toBe(9);
    expect(openingPlayer(roster, [], (id) => id !== 1)).toBe(3);
    expect(openingPlayer(roster, names, () => false)).toBeNull();
  });

  it('Watch chooses the active participating profile during the hold and never saves an automatic preference', async () => {
    const s = setup();
    const list = liveReplays(() => {}, { ...s.deps, source: { list: async () => [{ ...entry, profiles }] } });
    cleanup.push(() => list.dispose());
    await list.refresh();
    list.watch(entry.id, () => {});
    const { h, release } = await s.host();
    expect([h.client.held!(), h.client.serverTick(), h.spectator!.followed!()]).toEqual([true, 100, 3]);
    release();
    expect(h.client.playing()).toBe(true);
    h.client.toggle();
    release();
    expect(h.client.playing()).toBe(false);
    expect(s.set).not.toHaveBeenCalled();
  });

  function page(search: string, options: { slowStats?: boolean; guest?: boolean } = {}) {
    const s = setup();
    if (options.guest) s.deps.session.set('signed-out');
    let finish!: () => void;
    const pending = new Promise<void>((done) => { finish = done; });
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes('/api/stats/replay/')) return Response.json({ ...entry, matchId: 'match', host: 'a'.repeat(43) });
      if (url.includes('/api/stats/match/')) {
        if (options.slowStats) await pending;
        return Response.json({ match: {}, players: [], rounds: [{ winner: 0 }] });
      }
      return new Response(bytes as BodyInit);
    };
    const p = mountReplayPage(document, window, replayPageOf('/replay/' + entry.id, search, '/')!, {
      ...s.deps, base: 'https://match.test', fetch, poll: () => {},
      disc: { state: () => 'ready', choose: async () => false, error: () => '', onChange: () => () => {} },
    });
    cleanup.push(() => p.dispose());
    return { ...s, finish, calls };
  }

  it('keeps player IDs scoped to the same recorded occupant, even when a slot is reused', () => {
    const rows = [
      { kind: 'players' as const, tick: 100, players: [ALPHA, BRAVO] },
      { kind: 'players' as const, tick: 150, players: [ALPHA] },
      { kind: 'players' as const, tick: 200, players: [ALPHA, { ...BRAVO, name: 'Another' }] },
    ];
    expect(linkedPlayer(rows, 205, 125, 2)).toBeNull();
    expect(linkedPlayer(rows, 125, 205, 2)).toBeNull();
    expect(linkedPlayer(rows, 205, 125, 1)).toBe(1);
    expect(linkedPlayer(rows, 205, 205, 2)).toBe(2);
    expect(linkedPlayer(rows, 125, 125, 4)).toBeNull();
  });

  it.each([false, true])('plays the event at In and holds Out even on a slow frame (held rebuild %s)', async rebuild => {
    const s = page('?match=match&t=4s&tick=199&out=200&follow=2');
    const { h, attach, release } = await s.host();
    expect([h.client.held!(), h.client.serverTick(), h.spectator!.followed!()]).toEqual([true, 199, 2]);
    const votes: number[] = [];
    h.client.on(e => { if (e.type === 'votes') votes.push(e.count); });
    if (rebuild) {
      attach();
      await vi.waitFor(() => expect(h.client.serverTick()).toBe(199));
    }
    s.frame(1000);
    expect(votes).toEqual([]);
    release();
    expect(h.client.replayLoop).toBeNull();
    s.frame(9000);
    s.frame(1000);
    expect([h.client.serverTick(), h.client.playing()]).toEqual([200, false]);
    expect(votes).toEqual([1]);
    h.client.toggle();
    s.frame(1000);
    expect([h.client.serverTick(), h.client.playing()]).toEqual([220, true]);
    expect(votes).toEqual([1, 2]);
    expect(s.set).not.toHaveBeenCalled();
  });

  it('chooses the new occupant when a seat changes hands exactly at In', async () => {
    const s = page('?tick=300&out=310&follow=2');
    const { h } = await s.host();
    expect(h.client.roster().find(p => p.id === 2)?.name).toBe('Replacement');
    expect(h.spectator!.followed!()).toBe(2);
  });

  it('keeps a readable linked clip through a held rebuild, releases its bounds on an outside seek', async () => {
    const s = page('?t=1s&out=200&follow=1');
    const { h, attach, release } = await s.host();
    expect([h.client.serverTick(), h.spectator!.followed!()]).toEqual([120, 1]);
    attach();
    await vi.waitFor(() => expect(h.client.serverTick()).toBe(120));
    release();
    s.frame(5000);
    expect([h.client.serverTick(), h.client.playing()]).toEqual([200, false]);
    h.client.seek(350);
    h.client.toggle();
    s.frame(500);
    expect([h.client.serverTick(), h.client.playing()]).toEqual([360, true]);
  });

  it('ignores an invalid player or Out while preserving legacy starts, and releases on a seek away while playing', async () => {
    const s = page('?tick=201&follow=3&out=501');
    const { h, release } = await s.host();
    expect([h.client.serverTick(), h.spectator!.followed!()]).toEqual([201, 1]);   // invalid link falls back to the recording, never a private profile
    release();
    s.frame(1000);
    expect(h.client.serverTick()).toBe(221);
  });

  it('an explicit seek out of a linked range returns to ordinary playback immediately', async () => {
    const s = page('?tick=101&out=200&follow=2');
    const { h, release } = await s.host();
    release();
    h.client.seek(340);
    s.frame(1000);
    expect([h.client.serverTick(), h.client.playing()]).toEqual([360, true]);
  });

  it('a leaderboard link plays without waiting for stats, then updates the board in place', async () => {
    const s = page('?match=match', { slowStats: true });
    const { h } = await s.host();
    expect(h.spectator!.followed!()).toBe(1);
    const frame = document.querySelector('.mur__frame');
    s.finish();
    await vi.waitFor(() => expect(document.querySelector('[data-replay-result]')).toBeTruthy());
    expect(document.querySelector('.mur__frame')).toBe(frame);
  });

  for (const search of ['?tick=200&t=1s', '?tick=bad&t=5s']) {
    it('seeks under the hold before choosing from the recorded roster, preserving the public fetch and a held rebuild ' + search, async () => {
      const s = page(search);
      const { h, release, attach } = await s.host();
      expect([h.client.held!(), h.client.serverTick(), h.spectator!.followed!()]).toEqual([true, 200, 1]);
      const segment = s.calls.find(({ url }) => url.endsWith('/replays/' + entry.id + '?match=match'));
      expect(segment?.init?.credentials).toBe('omit');
      expect(segment?.init?.headers).toBeUndefined();
      expect(s.calls.some(({ url }) => url.includes('/replays/grant'))).toBe(false);
      h.client.seek(220);
      attach();
      await vi.waitFor(() => expect(h.client.serverTick()).toBe(220));
      expect([h.client.held!(), h.spectator!.followed!()]).toEqual([true, 1]);
      release();
      s.frame();
      expect([h.client.playing(), h.client.serverTick()]).toEqual([true, 220]);
      expect(s.set).not.toHaveBeenCalled();
    });
  }

  it('public Watch uses the recorded roster without consulting a signed-in account or sending its credentials', async () => {
    const s = page('');
    const { h } = await s.host();
    expect(s.calls.filter(({ url }) => url.includes('/account/'))).toHaveLength(0);
    for (const { init } of s.calls) {
      expect(init?.credentials).toBe('omit');
      expect(new Headers(init?.headers).has('authorization')).toBe(false);
    }
    expect(h.spectator!.followed!()).toBe(1);
  });

  it('a guest starts on a SEAL without querying private data', async () => {
    const s = page('', { guest: true });
    const { h } = await s.host();
    expect(h.spectator!.followed!()).toBe(1);
    expect(s.calls.some(({ url }) => url.includes('/account/'))).toBe(false);
  });

  it('waits through an empty spectator roster and skips a body the camera cannot follow', async () => {
    const s = page('?tick=200');
    let ready = false;
    const { h } = await s.host((id) => ready && id === 1, true);
    expect([h.client.playing(), h.client.serverTick(), h.spectator!.followed!()]).toEqual([true, 200, null]);
    ready = true;
    s.frame();
    expect(h.spectator!.followed!()).toBe(1);
    expect(s.set).not.toHaveBeenCalled();
  });

  it('drops a deferred linked camera when another player has taken its recorded seat', async () => {
    const s = page('?tick=101&out=400&follow=2', { guest: true });
    let ready = false;
    const { h, release } = await s.host(() => ready);
    expect(h.spectator!.followed!()).toBeNull();
    release();
    ready = true;
    s.frame(10_000);
    expect(h.client.serverTick()).toBe(301);
    expect(h.spectator!.followed!()).toBe(1);                 // the guest fallback, never seat 2's replacement
    expect(s.set).not.toHaveBeenCalled();
  });

  it('a manual choice before delayed match stats or a held rebuild survives both', async () => {
    const s = page('', { slowStats: true });
    const { h, attach, release } = await s.host();
    expect(h.spectator!.follow!(2)).toBe(true);
    s.finish();
    attach();
    await vi.waitFor(() => expect(h.spectator!.followed!()).toBe(2));
    release();
    s.frame();
    expect(h.spectator!.followed!()).toBe(2);
  });

  it('late match stats cannot move the automatic camera or a manual selection', async () => {
    const s = page('', { slowStats: true });
    const { h, release } = await s.host();
    expect(h.spectator!.followed!()).toBe(1);
    release();
    s.finish();
    await new Promise((done) => setTimeout(done, 0));
    s.frame();
    expect(h.spectator!.followed!()).toBe(1);
    h.spectator!.follow!(2);
    s.frame();
    expect(h.spectator!.followed!()).toBe(2);
  });
});
