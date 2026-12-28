// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import { HELD_RIFLE, HELD_SIDEARM, M67 } from '@s2u/scene';
import { BAKED_LOADOUT } from '../src/loadout';
import { FONT_TEXT_01 } from '../src/hudFont';
import { HudState } from '../src/hudState';
import type { WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { RemotePlayers } from '../src/remotePlayers';
import { RocketLauncher } from '../src/rocket';
import { packGround, type WalkMode } from '../src/walk';
import { bareMeta } from '../src/worldState';
import type { BodyRig, WalkingMap } from '../src/xboxPrototype/runtimeAssets';
import { walkingRuntime } from '../src/xboxPrototype/walkingRuntime';

type Objectives = typeof import('../src/xboxPrototype/walkingObjectives');
type Grenades = typeof import('../src/xboxPrototype/walkingGrenades');
type Talk = typeof import('../src/xboxPrototype/walkingTalk');
type World = typeof import('../src/xboxPrototype/walkingWorld');

/**
 * LITE-BREACH, the readers' fold of parts 1-2 (F1, F2; simulation track; reading, pending review): the real Lite runtime
 * over a stub socket (`xboxObjectiveRuntime.test.ts`'s), its parts' factories wrapped to keep what the runtime hands
 * them. F2: the throwables are handed the page's world (C4's targets, `../src/matchThrow` `setMap`), the action lane the
 * throwables' C4 and the rocket's own `up()` (`../src/matchMount`'s `grenade: throws.grenade`, `launcherUp:
 * throws.rocket.up()`), the Chat menu the action page's radio hooks (`../src/matchMount`'s `mountTaunts` call). F1: the
 * runtime counts its own non-lethal hurts as `NetPage.ownHurts` counts them and lends the count to the throwables
 * (`../src/matchThrow`'s `hurts`; R4P-248, D4:L453015) -- held against a real `NetPage` given the same events.
 */
const seen = vi.hoisted(() => ({}) as {
  objectives?: Parameters<Objectives['walkingObjectives']>[0]; objectivesOut?: ReturnType<Objectives['walkingObjectives']>;
  grenades?: Parameters<Grenades['walkingGrenades']>[0]; grenadesOut?: ReturnType<Grenades['walkingGrenades']>;
  talk?: Parameters<Talk['walkingTalk']>[0]; world?: ReturnType<World['walkingWorld']>;
});
vi.mock('../src/xboxPrototype/walkingObjectives', async (original) => {
  const real = await original<Objectives>();
  return { ...real, walkingObjectives: (d: Parameters<Objectives['walkingObjectives']>[0]) => (seen.objectivesOut = real.walkingObjectives(seen.objectives = d)) };
});
vi.mock('../src/xboxPrototype/walkingGrenades', async (original) => {
  const real = await original<Grenades>();
  return { ...real, walkingGrenades: (d: Parameters<Grenades['walkingGrenades']>[0]) => (seen.grenadesOut = real.walkingGrenades(seen.grenades = d)) };
});
vi.mock('../src/xboxPrototype/walkingTalk', async (original) => {
  const real = await original<Talk>();
  return { ...real, walkingTalk: (d: Parameters<Talk['walkingTalk']>[0]) => real.walkingTalk(seen.talk = d) };
});
vi.mock('../src/xboxPrototype/walkingWorld', async (original) => {
  const real = await original<World>();
  return { ...real, walkingWorld: (d: Parameters<World['walkingWorld']>[0]) => (seen.world = real.walkingWorld(d)) };
});

/** A HudState stand-in (`xboxTagsFeed.test.ts`'s): the RawHud's state with no submission. */
class TestHud extends HudState {
  protected build() {} protected clear() {} protected hasDrawables() { return true; }
  sizes() { return { white: { width: 1, height: 1 }, [FONT_TEXT_01.texture]: { width: 256, height: 256 } }; }
}

const clean: (() => void)[] = [];
afterEach(() => { for (const dispose of clean.splice(0).reverse()) dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const WELCOME = { type: 'welcome', id: 7, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Me', rules: 'classic',
  round: 1, rounds: 3, players: [], phase: 'play', epoch: 1, startTick: 0 } as unknown as ServerEvent;
const SPAWN = { type: 'spawn', id: 7, at: [0, 0, 0], yaw: 0, after: 0 } as ServerEvent;
/** The same spawn with a kit whose first equipment slot holds the M67 (`EQUIPMENT_SLOTS`' 2). */
const KIT_SPAWN = { ...SPAWN, kit: [BAKED_LOADOUT[0], BAKED_LOADOUT[1], M67.id, 0, 0] } as ServerEvent;
/** The room's `hurt` to the page's own seat: the parts' health (`MP_HEALTH` 8/30/30/50/30/30 whole). */
const hurt = (body: number, head = 8) => ({ type: 'hurt', health: [head, 30, 30, body, 30, 30], from: [0, 0, 0], part: 3 }) as ServerEvent;

/** The Lite runtime with its Chat menu mounted (the voice left out), over a stub socket. */
function mount() {
  let socket!: WebSocketLike;
  const sent: Record<string, unknown>[] = [];
  vi.stubGlobal('WebSocket', class {
    readyState = 1; bufferedAmount = 0; binaryType = 'arraybuffer';
    onopen = null; onclose = null; onmessage = null; onerror = null;
    constructor() { socket = this as unknown as WebSocketLike; }
    send(value: unknown) { if (typeof value === 'string') sent.push(JSON.parse(value) as Record<string, unknown>); }
    close() { this.readyState = 3; }
  });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const canvas = document.createElement('canvas'); document.body.append(canvas); clean.push(() => canvas.remove());
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    [{ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
      points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]) }],
    [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }]);
  const identity = () => new Float32Array(new Matrix4().elements);
  const body: BodyRig = { model: 'fixture', height: 20, at: null, fittings: [],
    parts: ['skel_root', 'rhand'].map((name, i) => ({ name, parent: i ? 0 : -1, bindLocal: identity(), bindWorld: identity(), bbox: new Float32Array([-1, -1, -1, 1, 1, 1]) })) };
  const runtime = walkingRuntime(canvas, { ground, meta: bareMeta(), doors: [], camera: null, origin: [0, 0, 0], metersPerUnit: 0.1 } as unknown as WalkingMap,
    { clips: [], table: null } as never, [body], { url: 'ws://fixture.invalid', map: 'MP2', name: 'Me' }, new TestHud(), null,
    { without: { menus: true, voice: true, voiceHud: true, voicePermission: true } });
  clean.push(() => runtime.dispose()); canvas.focus(); socket.onopen?.({} as Event);
  return { runtime, sent, server: (event: ServerEvent) => { socket.onmessage?.({ data: JSON.stringify(event) } as MessageEvent); } };
}

/** The full page's count (`NetPage.ownHurts`) over its own socket (`netPagePerimeter.test.ts`'s deps). */
function fullPage() {
  let socket: WebSocketLike | null = null;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
    resumeBody: () => undefined,
  } as unknown as WalkMode;
  const remote = { setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined } as unknown as RemotePlayers;
  const hud = { postMessage: () => undefined, setTimer: () => undefined, setHealth: () => undefined, setScoreRows: () => undefined, setRoundScreen: () => undefined, startRound: () => undefined };
  const net = new NetPage({ walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
    roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: (): WebSocketLike => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike),
  } as unknown as NetPageDeps, 'ws://test/ws', 'MP2', 'Me', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  clean.push(() => net.close());
  return { net, server: (event: ServerEvent) => { socket!.onmessage?.({ data: JSON.stringify(event) } as MessageEvent); } };
}

describe('LITE-BREACH fold: the runtime threads what parts 1-2 need, and counts its own hurts', () => {
  it('F2: the throwables get the page\'s world; the action lane the throwables\' C4 and the rocket\'s own up(); the Chat menu the radio\'s hooks', () => {
    const { server } = mount();
    server(WELCOME); server(SPAWN);
    expect(seen.world!.world()).not.toBeNull();
    expect(seen.grenades!.world!()).toBe(seen.world!.world());
    vi.spyOn(seen.grenadesOut!, 'c4Target').mockReturnValue(4);
    vi.spyOn(seen.grenadesOut!, 'plantC4').mockReturnValue(true);
    expect(seen.objectives!.grenade!.c4Target()).toBe(4);
    expect(seen.objectives!.grenade!.plantC4()).toBe(true);
    const up = vi.spyOn(RocketLauncher.prototype, 'up').mockReturnValue(true);
    expect(seen.objectives!.launcherUp!()).toBe(true);
    up.mockReturnValue(false);
    expect(seen.objectives!.launcherUp!()).toBe(false);
    const menu = { root: 'CALL AIRSTRIKE', rows: [] };
    vi.spyOn(seen.objectivesOut!, 'nodeAction').mockReturnValue(menu);
    vi.spyOn(seen.objectivesOut!, 'takeNodeActionAsk').mockReturnValue(true);
    expect(seen.talk!.nodeAction!()).toBe(menu);
    expect(seen.talk!.takeNodeActionAsk!()).toBe(true);
  });

  it('F1: its own non-lethal hurts counted as NetPage.ownHurts counts them -- a drop alive, not a lethal one, not a rise; a spawn whole again', () => {
    const lite = mount(), full = fullPage();
    const both = (event: ServerEvent) => { lite.server(event); full.server(event); };
    const counts: [number, number][] = [];
    const read = () => { counts.push([seen.grenades!.own!.hurts!(), full.net.ownHurts()]); };
    both(WELCOME); both(SPAWN); read();
    for (const event of [hurt(40), hurt(40), hurt(45), hurt(20), hurt(0), SPAWN, hurt(49), hurt(49, 0)]) { both(event); read(); }
    expect(counts.map(([, f]) => f)).toEqual([0, 1, 1, 1, 2, 2, 2, 3, 3]);
    expect(counts.map(([l]) => l)).toEqual(counts.map(([, f]) => f));
  });

  it('D1 (LATER 1456): the Lite\'s release request carries the hurt stamp NetPage\'s carries, by NetPage\'s rule, on the wire', () => {
    // `../src/netPage` `throwStartEvent` sends `lastHurtN ?? undefined`: 0 from its own spawn, null at its own resume, a
    // hurt's `n` when it is a whole number at or over 0 (`hurtStampThrowStart.test.ts`). The room refuses an older stamp
    // and keeps an unstamped request (match `room.ts` `throwStart`).
    const lite = mount(), full = fullPage();
    const fullSend = vi.spyOn(full.net.client, 'send');
    const both = (event: ServerEvent) => { lite.server(event); full.server(event); };
    const n = (k?: number) => ({ ...hurt(45), ...(k === undefined ? {} : { n: k }) }) as ServerEvent;
    const resume = { type: 'resume', id: 7, at: [0, 0, 0], yaw: 0, posture: 'stand', seq: 40, health: [8, 30, 30, 50, 30, 30],
      armour: [0, 0, 0, 0, 0, 0], loadout: [], rounds: [[], []], pouch: {}, weapon: 0, held: null } as unknown as ServerEvent;
    const stamps: [unknown, unknown][] = [];
    const read = () => {
      full.net.throwStartEvent('M67', 3);
      const sent = fullSend.mock.calls.map((c) => c[0] as unknown as Record<string, unknown>).filter((m) => m.type === 'throwStart').at(-1)!;
      stamps.push([seen.grenades!.own!.hurtN?.() ?? undefined, sent.hurt]);
    };
    both(WELCOME); read();
    for (const event of [n(1), n(3), KIT_SPAWN, n(), n(2), resume, n(4)]) { both(event); read(); }
    expect(stamps.map(([, f]) => f)).toEqual([undefined, 1, 3, 0, 0, 2, undefined, 4]);
    expect(stamps.map(([l]) => l)).toEqual(stamps.map(([, f]) => f));
  });

  it('D1 on the wire: the runtime\'s own M67 wound up and let go -- its `throwStart` stamped with the runtime\'s last hurt', () => {
    // A fresh mount: the Lite refuses to step once its own seat is resumed (an experiment's limit), so no resume here.
    const lite = mount();
    lite.server(WELCOME); lite.server(KIT_SPAWN); lite.server({ ...hurt(45), n: 5 } as ServerEvent);
    const g = seen.grenadesOut!, steps = (k: number) => { for (let i = 0; i < k; i++) lite.runtime.step(1 / 30, performance.now()); };
    expect(g.kit.selectEquipment(1)).toBe(true);
    steps(30); g.trigger(true); steps(60); g.trigger(false); steps(60);
    expect(lite.sent.filter((m) => m.type === 'throwStart').map((m) => m.hurt)).toEqual([5]);
  });
});
