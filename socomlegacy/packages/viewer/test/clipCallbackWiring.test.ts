// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Group } from 'three';
import { mountActions, type MatchActionsDeps } from '../src/matchActions';
import { mountMatch, type MatchRenderer, type MatchWindow } from '../src/matchMount';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import { pinnedMatchSocket } from '../src/connectHost';
import { blankLibraryMap, floorMesh } from '../src/forge/matchMap';
import { Effects } from '../src/effects';
import type { LoadedMap } from '../src/loadMap';
import type { LoadedBody } from '../src/body';
import type { GameLobbyHandOff } from '../src/gameLobbyHost';
import type { ServerEvent } from '../src/net/protocol';

/** The own body's views, each a group with every other member a no-op (a test's body: nothing drawn). */
const built: Group[] = [];
vi.mock('../src/bodyView', async (original) => ({
  ...(await original<typeof import('../src/bodyView')>()),
  buildBody: () => {
    const group = new Group();
    built.push(group);
    const stats = { character: null, model: 'stub', dressedBy: '', fittingNames: [], missing: [], height: 0, eye: null, at: null, yaw: null, hiddenGear: [] };
    return new Proxy({ group, stats, shade: 1 } as Record<string | symbol, unknown>, {
      get: (t, k) => (k in t ? t[k] : k === 'addProp' ? () => new Group() : k === 'setGearVisible' ? () => false : () => undefined),
    });
  },
}));

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); built.length = 0; });

/**
 * Research 91 section 23.2 (PR 1103; the hub review of 6bb85cf4fe, F2 and L2): where the page stops the effects rooted
 * on its bodies, wired.
 *
 * - A replay's seek (`ReplayClient.onSeek`, heard by the action part, `./matchActions` `followSeek`) stops them all
 *   (`MatchFirearm.stopBodyEffects` -> `Effects.stopRooted`): the seek lays the target's state, and a squirt from the old
 *   playhead must not ride a body drawn alive there. A browser adaptation (the original has no replay).
 * - The page's own body replaced (`OwnBody`'s `gone` op) hands its old group to `MatchFirearm.clipBodyGone` on both
 *   pages (`./matchMount`, `./main`) -- BODY_GONE_EFFECTS_PLACEHOLDER. Those two are page scripts' object literals; this
 *   reads their source (source inspection: a line deleted turns this red).
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');

/** The action part with only what the seek reaches: the grenades' clears and the firearm's stop. */
function actionsOf(firearm: Partial<MatchActionsDeps['firearm']>, cleared: string[]) {
  return mountActions({
    walk: {
      mode: () => 'walk' as const, isDead: () => false, isLocked: () => false, feet: () => null, fireAim: () => null,
      setCamera: () => true, setLocked: () => undefined, setActionFilter: () => undefined, setNetTap: () => undefined,
      syncVictoryMotion: () => undefined, victoryMotionActive: () => false,
    },
    fly: { pose: () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }) },
    doors: { target: () => null, action: () => false },
    traversal: { cancelAction: () => undefined, padLanes: () => undefined, hudClimb: () => null, traversal: () => null, holdAllowed: () => true },
    grenade: { c4Target: () => null, plantC4: () => false, cancelMenuHold: () => undefined, clearAir: () => { cleared.push('air'); } },
    play: { startVictory: () => false, stopVictory: () => undefined, resetVictory: () => undefined, victoryActive: () => false, victoryState: () => null },
    firearm: { held: () => undefined, fire: { subscribe: () => () => undefined }, ...firearm },
    net: () => null, map: () => null, view: () => null, world: () => null,
    remote: { teamOf: () => null, feet: () => null },
    bombView: {},
  } as unknown as MatchActionsDeps);
}

describe('a replay seek stops the blood on the bodies (the action part\'s seek listener)', () => {
  it('the seek calls the firearm\'s stopBodyEffects beside the air\'s clear; a client with no seeks (live) never does', () => {
    const cleared: string[] = [];
    const stop = vi.fn(() => { cleared.push('blood'); });
    const acts = actionsOf({ stopBodyEffects: stop } as Partial<MatchActionsDeps['firearm']>, cleared);
    let seek: (() => void) | null = null;
    acts.follow({ on: () => () => undefined, onSeek: (l: () => void) => { seek = l; return () => { seek = null; }; } } as never);
    expect(seek).not.toBeNull();
    expect(stop).not.toHaveBeenCalled();
    seek!();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(cleared).toContain('blood');
    acts.follow({ on: () => () => undefined } as never);           // a live client: no seek to hear
    expect(seek).toBeNull();
  });
});

/**
 * The delta review of fe2b66d431, D-L2: the match page mounted on fakes (the forge mounts' harness), its map holding a
 * SEAL and a Terrorist body; the seat's side changes (`promoted`), the own body is rebuilt (`OwnBody.follow`), and the old
 * view's group reaches the effects (`Effects.stopUsingNode`) through the firearm's `clipBodyGone`.
 */
describe('the match page\'s own body replaced hands its old group to the effects (matchMount, behaviour)', () => {
  it('a side change rebuilds the own body: the SEAL view\'s group is stopped on (stopUsingNode); nothing before it', async () => {
    const stopped = vi.spyOn(Effects.prototype, 'stopUsingNode');
    const socket = { binaryType: '', readyState: 1, send() {}, close() {} } as unknown as WebSocketLike;
    const idle: NetWalk = { setNetTap() {}, respawn: () => false, nudge() {}, setLocked() {} };
    const client = new NetClient({ url: 'loopback:', map: 'MP2', name: 'fixture', socket: () => socket }, idle);
    const welcome = { type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'fixture',
      players: [], rules: 'classic', round: 1, rounds: 11, ghost: false } as unknown as ServerEvent;
    socket.onopen?.({}); socket.onmessage?.({ data: JSON.stringify(welcome) });
    const handOff: GameLobbyHandOff = { mediusWorldId: 0, gameName: 'GAME', mission: 'MP2', lateJoiner: false, client,
      pinned: pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false),
      ticket: '', held: true, welcome: welcome as GameLobbyHandOff['welcome'], roundStart: null };
    const frames = new Map<number, FrameRequestCallback>(); let next = 0, now = 0;
    const win: MatchWindow = { requestAnimationFrame: (cb) => { frames.set(++next, cb); return next; }, cancelAnimationFrame: (id) => { frames.delete(id); },
      addEventListener() {}, removeEventListener() {}, navigator: { getGamepads: () => [] } };
    const renderer = { backend: 'webgpu', render() {}, resize() {}, setClearColor() {},
      renderer: { autoClear: true, getDrawingBufferSize: (v: { x: number; y: number }) => { v.x = 640; v.y = 448; return v; }, render() {} } } as unknown as MatchRenderer;
    const map = blankLibraryMap('MP2', 1200);
    map.world = [floorMesh(1200)];
    const stubBody = (name: string): LoadedBody => ({ name, model: name, parts: [], subMeshes: [], fittings: [] }) as unknown as LoadedBody;
    const seal = stubBody('seal'), terrorist = stubBody('terrorist');
    const match = mountMatch(document.body, { client, events: [welcome], handOff, holds() {},
      assets: Promise.resolve({ map: { ...map, body: seal, terrorist } as LoadedMap, clips: null }), renderer: async () => renderer, win });
    const frame = (): void => { const pending = [...frames.values()]; frames.clear(); now += 16; pending.forEach((cb) => cb(now)); };
    try {
      await new Promise((r) => setTimeout(r, 0));
      frame();
      expect(built.length, 'the SEAL view built').toBeGreaterThan(0);
      const sealGroup = built[built.length - 1]!;
      expect(stopped.mock.calls.some(([g]) => g === sealGroup)).toBe(false);
      socket.onmessage?.({ data: JSON.stringify({ type: 'promoted', team: 'terrorist', ghost: false, char: 0 }) });
      frame();
      expect(built[built.length - 1], 'the Terrorist view built').not.toBe(sealGroup);
      expect(stopped.mock.calls.some(([g]) => g === sealGroup), 'the SEAL view\'s group stopped on').toBe(true);
    } finally { match.close(); }
  });
});

/**
 * `./main` (the test room) is a page script with no mount harness: its own body's op is read off its source, comments
 * stripped and its parameter named by the match (source inspection: the line deleted, commented out or pointed
 * elsewhere turns this red; a rename of the parameter does not).
 */
describe('the test room\'s own body replaced hands its group to the firearm (./main; source inspection)', () => {
  it('./main: gone -> firearm.clipBodyGone(<the view>.group), not commented out', () => {
    const text = readFileSync(resolve(SRC, 'main.ts'), 'utf8').replace(/\/\/[^\n]*/g, '');
    const at = text.indexOf('new OwnBody<BodyView>({');
    expect(at, 'its own body').toBeGreaterThan(0);
    expect(text.slice(at, text.indexOf('});', at))).toMatch(/gone: \((\w+)\) => firearm\.clipBodyGone\(\1\.group\)/);
  });
});
