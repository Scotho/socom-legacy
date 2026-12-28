import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import type { ReplayRecord } from '../../match/src/replay/format';
import { AT_REST, hudPass } from '../src/hudLayout';
import { HudState } from '../src/hudState';
import type { WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { RemotePlayers } from '../src/remotePlayers';
import { asNetClient, ReplayClient, type LoadedSegment } from '../src/replay/replayClient';
import { ROUND_SCREENS_AFTER_S, roundScreenLayout } from '../src/roundScreens';
import type { WalkMode } from '../src/walk';
import { ALPHA, body, BRAVO, header } from './replayFixture';

/**
 * HUD-ROUND-SCORE through the page (**a browser adaptation**, the owner's departure, OT.R237 (3): "yes as a setting, on by
 * default"): the room's real messages into a `NetPage` with a real HUD model. The in-round score is drawn in a match of
 * more than one round only, never in an offline room, and never with the setting off; the scoreboard keeps the wins in
 * every case. Fake sockets and a made replay segment: no server, no browser.
 */

afterEach(() => { vi.restoreAllMocks(); });

const PIN = JSON.parse(readFileSync(resolve(import.meta.dirname, 'golden/hudBitmaps.json'), 'utf8')) as { bitmaps: Record<string, { width: number; height: number }> };
const SIZES: Record<string, { width: number; height: number }> = { ...PIN.bitmaps, white: { width: 1, height: 1 } };
const PS2 = { width: 640, height: 448 };
const WINS = { seal: 3, terrorist: 2 };

class TestHud extends HudState {
  protected build() {} protected clear() {} protected hasDrawables() { return true; }
  sizes() { return SIZES; }
}

const welcome = (over: Record<string, unknown> = {}): ServerEvent => ({
  type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'socomc',
  players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] }, ...over,
} as ServerEvent);
const roundStart = (rounds: number): ServerEvent => ({ type: 'roundStart', round: 1, seconds: 360, wins: WINS, rounds, epoch: 1, startTick: 0 });
const score: ServerEvent = { type: 'score', rows: [], timeLeft: null, spectators: [], wins: WINS };
const roundOver: ServerEvent = {
  type: 'roundOver', round: 6, winner: 'seal', wins: { seal: 4, terrorist: 2 }, matchOver: false, screens: [{ screen: 'roundComplete', seconds: 5 }],
};

/** The page's other parts as fakes; the HUD is the real model. */
function partsOf(hud: TestHud): NetPageDeps {
  const remote = {
    setTeam: () => undefined, setType: () => undefined, setKit: () => undefined, forget: () => undefined, died: () => undefined,
    hydrateCorpse: () => undefined, markGhost: () => undefined, clear: () => undefined, frame: () => undefined, bodies: () => [],
    setEscortee: () => undefined, setOpacity: () => undefined, feet: () => null, playerType: () => 0,
  } as unknown as RemotePlayers;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined,
    setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk', setFlinchPose: () => undefined,
    setDead: () => undefined, feet: () => [0, 0, 0],
  } as unknown as WalkMode;
  return {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
    newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM], roundScore: true,
  };
}

/** Whether the in-round HUD draws the score, from the model the page fed. */
const inRound = (hud: TestHud): boolean =>
  hudPass(PS2, hud.state().model, SIZES, AT_REST, false, null).quads.some((q) => q.element === 'roundScore');
/** The numbers beside the captions of the round screen up now. */
const onScreen = (hud: TestHud): string[] =>
  roundScreenLayout(hud.state().model.roundScreen!, PS2, SIZES).texts.filter((t) => t.role === 'roundScore').map((t) => t.text);

/** A page on a fake socket, its clock the test's. */
function livePage(over: Partial<NetPageDeps> = {}, url = 'ws://test/ws') {
  let t = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => t);
  const hud = new TestHud();
  const sockets: WebSocketLike[] = [];
  const net = new NetPage({
    ...partsOf(hud), ...over,
    socket: () => { sockets.push({ binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike); return sockets.at(-1)!; },
  }, url, 'MP2', 'socomc', undefined, false, 'classic');
  sockets.at(-1)!.onopen?.({});
  const server = (ev: ServerEvent): void => { sockets.at(-1)!.onmessage?.({ data: JSON.stringify(ev) }); };
  const camera = new PerspectiveCamera();
  return {
    hud, server,
    /** The round over, and one page frame a second into its ROUND COMPLETE. */
    roundComplete: (): void => {
      server(roundOver);
      t += (ROUND_SCREENS_AFTER_S + 1) * 1000;
      server({ type: 'pong', t, tick: 0 } as ServerEvent);
      net.frame(1 / 60, camera, false);
    },
  };
}

describe('HUD-ROUND-SCORE: drawn only where a match has more than one round', () => {
  it('a classic match draws it, from a join into the round as from its start', () => {
    const p = livePage();
    p.server(welcome()); p.server(score);
    expect(inRound(p.hud)).toBe(true);
    p.server(roundStart(11)); p.server(score);
    expect(inRound(p.hud)).toBe(true);
  });

  it('a respawn room draws none, whatever count it is told; the scoreboard still has the wins', () => {
    for (const rounds of [1, 11]) {
      const p = livePage();
      p.server(welcome({ rules: 'respawn', rounds })); p.server(roundStart(rounds)); p.server(score);
      expect(inRound(p.hud), String(rounds)).toBe(false);
      expect(p.hud.state().model.scoreRows.wins).toEqual(WINS);
    }
  });

  it('a one-round classic game draws none; a round start naming another count is followed', () => {
    const p = livePage();
    p.server(welcome({ rounds: 1 })); p.server(roundStart(1)); p.server(score);
    expect(inRound(p.hud)).toBe(false);
    expect(p.hud.state().model.scoreRows.wins).toEqual(WINS);
    p.server(roundStart(5));
    expect(inRound(p.hud)).toBe(true);
    p.server(roundStart(1));
    expect(inRound(p.hud)).toBe(false);
  });
});

describe('HUD-ROUND-SCORE: not in an offline room', () => {
  // The test room's offline match is told `solo`; the Forge's Play mounts the game's own match on the loopback's client.
  it.each([
    ['the offline match (solo)', { solo: true }, 'loopback:'],
    ['the Forge\'s Play (a loopback client)', {}, 'loopback:'],
  ] as const)('%s: neither place draws it; the scoreboard still has the wins', (_name, over, url) => {
    const p = livePage(over, url);
    p.server(welcome()); p.server(roundStart(11)); p.server(score);
    expect(inRound(p.hud)).toBe(false);
    expect(p.hud.state().model.scoreRows.wins).toEqual(WINS);
    p.roundComplete();
    expect(p.hud.state().model.roundScreen).toMatchObject({ kind: 'roundComplete', wins: { seal: 4, terrorist: 2 } });
    expect(onScreen(p.hud)).toEqual([]);
  });
});

describe('HUD-ROUND-SCORE: the setting (`../src/roundScore`)', () => {
  it('on: the round and the round screen both show it', () => {
    const p = livePage();
    p.server(welcome()); p.server(roundStart(11)); p.server(score);
    expect(inRound(p.hud)).toBe(true);
    p.roundComplete();
    expect(onScreen(p.hud)).toEqual(['4', '2']);
  });

  it('off, or not told: neither does; the scoreboard draws exactly what it draws with it on', () => {
    const board = (hud: TestHud) => hudPass(PS2, { ...hud.state().model, scoreboard: true }, SIZES, AT_REST, false, null).quads;
    const on = livePage();
    on.server(welcome()); on.server(roundStart(11)); on.server(score);
    for (const roundScore of [false, undefined]) {
      const p = livePage({ roundScore });
      p.server(welcome()); p.server(roundStart(11)); p.server(score);
      expect(inRound(p.hud)).toBe(false);
      expect(p.hud.state().model.scoreRows.wins).toEqual(WINS);
      expect(board(p.hud)).toEqual(board(on.hud));
      p.roundComplete();
      expect(onScreen(p.hud)).toEqual([]);
    }
  });
});

describe('HUD-ROUND-SCORE in a replay: its welcome says 11 rounds until a recorded `roundStart` names the count', () => {
  const HZ = 60;
  function segment(rules: 'classic' | 'respawn', events: readonly [number, ServerEvent][]): LoadedSegment {
    const h = header({ rules }), end = 600;
    const records: ReplayRecord[] = [{ kind: 'header', header: h }, { kind: 'players', tick: 0, players: [ALPHA, BRAVO] }];
    for (let tick = 0; tick <= end; tick++) {
      for (const [at, event] of events) if (at === tick) records.push({ kind: 'event', tick, event });
      if (tick % 2 === 0) records.push({ kind: 'snap', tick, bodies: [body(1, tick), body(2, -tick)] });
    }
    records.push({ kind: 'end', tick: end, reason: 'closed' });
    return { header: h, records, truncated: false };
  }
  async function replayPage(seg: LoadedSegment) {
    let now = 0;
    const replay = new ReplayClient(Promise.resolve(seg), { name: 'Watcher', map: 'MP2', now: () => now });
    const hud = new TestHud();
    const net = new NetPage({ ...partsOf(hud), client: () => asNetClient(replay) }, 'replay:', 'MP2', 'Watcher', undefined, true, 'classic');
    await replay.ready;
    return { hud, net, replay, wait: (ticks: number): void => { now += (ticks * 1000) / HZ; replay.advance(); } };
  }

  it('a respawn replay opened mid-round (no `roundStart` in it), played and sought: none', async () => {
    const p = await replayPage(segment('respawn', [[100, score]]));
    p.wait(200);
    expect(p.hud.state().model.scoreRows.wins).toEqual(WINS);
    expect(inRound(p.hud)).toBe(false);
    p.replay.seek(400);
    expect(p.hud.state().model.scoreRows.wins).toEqual(WINS);
    expect(inRound(p.hud)).toBe(false);
  });

  it('a one-round classic replay: none before its `roundStart`, after it, or sought to either side', async () => {
    const p = await replayPage(segment('classic', [[50, score], [100, roundStart(1)], [101, score]]));
    p.wait(60);
    expect(p.hud.state().model.scoreRows.wins).toEqual(WINS);
    expect(inRound(p.hud)).toBe(false);
    p.wait(140);
    expect(inRound(p.hud)).toBe(false);
    for (const tick of [60, 400]) { p.replay.seek(tick); expect(inRound(p.hud), String(tick)).toBe(false); }
  });

  it('a classic match\'s replay draws it from its `roundStart`, and sought into the round', async () => {
    const p = await replayPage(segment('classic', [[100, roundStart(11)], [101, score]]));
    p.wait(200);
    expect(inRound(p.hud)).toBe(true);
    p.replay.seek(400);
    expect(inRound(p.hud)).toBe(true);
  });
});
