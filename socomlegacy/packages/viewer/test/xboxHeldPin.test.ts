// @vitest-environment jsdom
/**
 * A held grenade on the Lightweight page when something takes the trigger (the values comparison of 2026-12-22; reading,
 * pending review): the real runtime over a stub socket, its own menus, a pad to press.
 *
 * START: in the original the open sets the controller's menu number +0x221 to 3 (`FUN_0059d240`, r4 D4:L495294-495304), and
 * the wind-up with its release runs only where the input test answers 0 (D4:L494094, 494421-494487; `FUN_0059c140`
 * D4:L494708-494709, 494812-494858): nothing is thrown under the menu.
 *
 * The page losing focus or hidden (a browser adaptation; the console has no such case): `bindPrototypeCombat`'s handlers
 * let the trigger go, which throws nothing. The lost pad is not that case: the original zeroes its buttons
 * (`FUN_002f7920` D4:L200028-200060), a let-go, and online it throws -- held below as it is.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import { M67 } from '@s2u/scene';
import { BAKED_LOADOUT } from '../src/loadout';
import { FONT_TEXT_01 } from '../src/hudFont';
import { HudState } from '../src/hudState';
import type { WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import { packGround } from '../src/walk';
import { bareMeta } from '../src/worldState';
import type { BodyRig, WalkingMap } from '../src/xboxPrototype/runtimeAssets';
import { walkingRuntime } from '../src/xboxPrototype/walkingRuntime';

type Grenades = typeof import('../src/xboxPrototype/walkingGrenades');
type Menus = typeof import('../src/xboxPrototype/walkingMenus');
const seen = vi.hoisted(() => ({}) as { grenades?: ReturnType<Grenades['walkingGrenades']>; menus?: ReturnType<Menus['walkingMenus']> });
vi.mock('../src/xboxPrototype/walkingGrenades', async (original) => {
  const real = await original<Grenades>();
  return { ...real, walkingGrenades: (d: Parameters<Grenades['walkingGrenades']>[0]) => (seen.grenades = real.walkingGrenades(d)) };
});
vi.mock('../src/xboxPrototype/walkingMenus', async (original) => {
  const real = await original<Menus>();
  return { ...real, walkingMenus: (d: Parameters<Menus['walkingMenus']>[0]) => (seen.menus = real.walkingMenus(d)) };
});

/** A HudState stand-in (`xboxTagsFeed.test.ts`'s): the RawHud's state with no submission. */
class TestHud extends HudState {
  protected build() {} protected clear() {} protected hasDrawables() { return true; }
  sizes() { return { white: { width: 1, height: 1 }, [FONT_TEXT_01.texture]: { width: 256, height: 256 } }; }
}

const clean: (() => void)[] = [];
afterEach(() => { for (const dispose of clean.splice(0).reverse()) dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const R1 = 5, START = 9;

/** The Lite runtime, spawned with an M67 in the first equipment slot, the M67 up and its pin pulled on the pad. */
function pinPulled() {
  let socket!: WebSocketLike;
  const sent: { type: string; kind?: string }[] = [];
  vi.stubGlobal('WebSocket', class {
    readyState = 1; bufferedAmount = 0; binaryType = 'arraybuffer';
    onopen = null; onclose = null; onmessage = null; onerror = null;
    constructor() { socket = this as unknown as WebSocketLike; }
    send(value: unknown) { if (typeof value === 'string') sent.push(JSON.parse(value) as { type: string }); }
    close() { this.readyState = 3; }
  });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const pad = { index: 0, id: 'fixture pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], timestamp: 0,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
  let pads: unknown[] = [pad];
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads });
  clean.push(() => { delete (navigator as { getGamepads?: unknown }).getGamepads; });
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
    { without: { talk: true, voice: true, voiceHud: true, voicePermission: true } });
  clean.push(() => runtime.dispose()); canvas.focus(); socket.onopen?.({} as Event);
  const server = (event: unknown) => { socket.onmessage?.({ data: JSON.stringify(event) } as MessageEvent); };
  server({ type: 'welcome', id: 7, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Me', rules: 'classic',
    round: 1, rounds: 3, players: [], phase: 'play', epoch: 1, startTick: 0 });
  server({ type: 'spawn', id: 7, at: [0, 0, 0], yaw: 0, after: 0, kit: [BAKED_LOADOUT[0], BAKED_LOADOUT[1], M67.id, 0, 0] } as ServerEvent);
  let now = performance.now();
  const run = (frames: number) => { for (let i = 0; i < frames; i++) runtime.step(1 / 60, now += 1000 / 60); };
  const press = (b: number, down: boolean) => { pad.buttons[b] = { pressed: down, touched: down, value: down ? 1 : 0 }; pad.timestamp++; };
  const tap = (b: number) => { press(b, true); run(1); press(b, false); run(1); };
  run(150);                                             // past START's 2 s lockout
  expect(seen.grenades!.kit.selectEquipment(1)).toBe(true);
  const full = seen.grenades!.kit.left('M67');
  press(R1, true); run(20);
  expect(seen.grenades!.kit.phase()).toBe('holding');   // the pin really pulled
  /** The throws told to the room and what the pouch has lost. */
  const thrown = () => [sent.filter((m) => m.type === 'throw' && m.kind === 'M67').length, full - seen.grenades!.kit.left('M67')];
  return { runtime, canvas, run, press, tap, thrown, unplug: () => { pads = []; } };
}

describe('a pin pulled on the Lightweight page, and something takes the trigger', () => {
  it('the control: let go, it is thrown once', () => {
    const p = pinPulled();
    p.press(R1, false); p.run(120);
    expect(p.thrown()).toEqual([1, 1]);
  });

  it('START with R1 still down: nothing thrown, the grenade kept', () => {
    const p = pinPulled();
    p.tap(START);
    expect(seen.menus!.startMenu.isOpen()).toBe(true);
    p.run(120);
    expect(p.thrown()).toEqual([0, 0]);
    expect([seen.grenades!.kit.held(), seen.grenades!.kit.phase()]).toEqual(['M67', 'ready']);
  });

  it.each([
    ['the canvas loses focus', (c: HTMLCanvasElement) => { c.blur(); }],
    ['the window loses focus', () => { window.dispatchEvent(new Event('blur')); }],
    ['the page is hidden', () => { vi.spyOn(document, 'hidden', 'get').mockReturnValue(true); document.dispatchEvent(new Event('visibilitychange')); }],
  ])('%s with the pad connected: nothing thrown, the grenade kept', (_name, lose) => {
    const p = pinPulled();
    lose(p.canvas); p.run(120);
    expect(p.thrown()).toEqual([0, 0]);
    expect([seen.grenades!.kit.held(), seen.grenades!.kit.phase()]).toEqual(['M67', 'ready']);
  });

  it('after the focus loss R1 let go throws nothing; a fresh press and let-go throws once', () => {
    const p = pinPulled();
    p.canvas.blur(); p.run(5); p.press(R1, false); p.run(120);
    expect(p.thrown()).toEqual([0, 0]);
    p.press(R1, true); p.run(20); p.press(R1, false); p.run(120);
    expect(p.thrown()).toEqual([1, 1]);
  });

  it('the pad lost, the canvas in focus: thrown, as the original online (FUN_002f7920 zeroes its buttons)', () => {
    const p = pinPulled();
    p.unplug(); p.run(120);
    expect(p.thrown()).toEqual([1, 1]);
  });
});
