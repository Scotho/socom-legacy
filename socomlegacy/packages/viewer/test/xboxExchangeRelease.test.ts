// @vitest-environment jsdom
/**
 * XBOX-EXCHANGE-RELEASE (the Xbox lightweight fork; a browser memory adaptation, product track): a finished lightweight
 * match lets its WEAPON EXCHANGE go. The exchange (`../src/matchExchange` `mountExchange`) keeps a `blur` listener on
 * the window; the runtime's `dispose` names each part it lets go, and the exchange was not among them (`owned` runs only
 * on a failed mount), so every finished match -- its map, its HUD, its sound data -- stayed reachable from the window
 * and the next map decoded on top (Series X, v0.4.32.2, three maps: the app's processes 710, 765, 951 MiB).
 */
import { afterEach, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import { HudState } from '../src/hudState';
import { FONT_TEXT_01 } from '../src/hudFont';
import { packGround } from '../src/walk';
import { bareMeta } from '../src/worldState';
import type { ServerEvent } from '../src/net/protocol';
import type { WebSocketLike } from '../src/net/client';
import type { BodyRig, WalkingMap } from '../src/xboxPrototype/runtimeAssets';
import { walkingRuntime } from '../src/xboxPrototype/walkingRuntime';

/** A HudState stand-in: the RawHud's state with no submission. */
class TestHud extends HudState {
  protected build() {} protected clear() {} protected hasDrawables() { return true; }
  sizes() { return { white: { width: 1, height: 1 }, [FONT_TEXT_01.texture]: { width: 256, height: 256 } }; }
}

const clean: (() => void)[] = [];
afterEach(() => { for (const dispose of clean.splice(0).reverse()) dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('a disposed lightweight match leaves no listener of its own on the window (WEAPON EXCHANGE\'s blur among them)', () => {
  let socket!: WebSocketLike;
  vi.stubGlobal('WebSocket', class {
    readyState = 1; bufferedAmount = 0; binaryType = 'arraybuffer';
    onopen = null; onclose = null; onmessage = null; onerror = null;
    constructor() { socket = this; }
    send() {}
    close() { this.readyState = 3; }
  });
  // The window's listeners, as the match adds and removes them.
  const held = new Map<string, Set<unknown>>();
  const add = window.addEventListener.bind(window), remove = window.removeEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((type: string, fn: unknown, options?: unknown) => {
    (held.get(type) ?? held.set(type, new Set()).get(type)!).add(fn); add(type, fn as EventListener, options as AddEventListenerOptions);
  });
  vi.spyOn(window, 'removeEventListener').mockImplementation((type: string, fn: unknown, options?: unknown) => {
    held.get(type)?.delete(fn); remove(type, fn as EventListener, options as EventListenerOptions);
  });
  const canvas = document.createElement('canvas'); document.body.append(canvas); clean.push(() => canvas.remove());
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    [{ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
      points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]) }],
    [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }]);
  const identity = () => new Float32Array(new Matrix4().elements);
  const body: BodyRig = { model: 'fixture', height: 20, at: null, fittings: [],
    parts: ['skel_root', 'rhand'].map((name, i) => ({ name, parent: i ? 0 : -1,
      bindLocal: identity(), bindWorld: identity(), bbox: new Float32Array([-1, -1, -1, 1, 1, 1]) })) };
  // Online, with a HUD and its menus: the mount that carries WEAPON EXCHANGE (the talk part left out, as the fixtures do).
  const runtime = walkingRuntime(canvas, { ground, meta: bareMeta(), doors: [], camera: null, origin: [0, 0, 0], metersPerUnit: 0.1 } as unknown as WalkingMap,
    { clips: [], table: null }, [body], { url: 'ws://fixture.invalid', map: 'MP2', name: 'Fixture' }, new TestHud(), null, { without: { talk: true } });
  clean.push(() => runtime.dispose()); socket.onopen?.({});
  socket.onmessage?.({ data: JSON.stringify({ type: 'welcome', id: 1, version: 4, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0,
    name: 'Fixture', players: [{ id: 1, name: 'Fixture', team: 'seal' }], phase: 'play' } as unknown as ServerEvent) });
  expect(held.get('blur')?.size ?? 0).toBeGreaterThan(0);   // non-vacuity: the exchange is mounted and listening
  runtime.dispose();
  expect([...held].filter(([, fns]) => fns.size > 0).map(([type, fns]) => `${type} x${fns.size}`)).toEqual([]);
});
