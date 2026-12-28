// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import type { CameraParams } from '@s2u/scene';
import { CAMERA_CLIP_NEAR_SHARE_READING } from '../src/camera';
import { packGround } from '../src/walk';
import { bareMeta } from '../src/worldState';
import type { WebSocketLike } from '../src/net/client';
import type { BodyRig } from '../src/xboxPrototype/runtimeAssets';
import { walkingRuntime } from '../src/xboxPrototype/walkingRuntime';

/**
 * The Lite's drawn camera clips at the game camera's own near (the main controller's R2849 (4) / R2851 (1); seat-xbox-3's
 * line of 2026-12-16T01:03:23Z): the Lite sets its own clip planes (`walkingRuntime`, not the match page's), so it takes
 * `gameCameraNear` of the map's `m_near_plane` itself -- 0.2 on every disc map, whose `cameras/camera` records all carry 4
 * (`cameraParamsDisc.test.ts`) -- and keeps the map's own `m_far_plane` as its far. A map with no record (none on the
 * disc; the fixtures' `camera: null`) keeps the Lite's own 1 and 10000: no reading of the original stands behind them.
 * Research 90 §10.4. Mounted through the real runtime, as `xboxOwnSide.test.ts` mounts it.
 */

const clean: (() => void)[] = [];
afterEach(() => { for (const dispose of clean.splice(0).reverse()) dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** A synthetic `cameras/camera` record: MP2's near / MID / far (4 / 640 / 640, `cameraParamsDisc.test.ts`'s census). */
const RECORD: CameraParams = { fogColor: [0.18, 0.18, 0.23], fogNear: 300, fogFar: 590, fogTop: 0, fogBottom: 0, fogEnabled: true,
  fogAltitude: false, fogDirectional: false, nearPlane: 4, farPlane: 640, mid: 640, hfov: 0.6, vfov: 0.45 };

function mount(camera: CameraParams | null) {
  vi.stubGlobal('WebSocket', class {
    readyState = 1; bufferedAmount = 0; binaryType = 'arraybuffer';
    onopen = null; onclose = null; onmessage = null; onerror = null;
    send() { /* nothing read back */ }
    close() { this.readyState = 3; }
  } as unknown as WebSocketLike);
  const canvas = document.createElement('canvas'); document.body.append(canvas); clean.push(() => canvas.remove());
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    [{ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
      points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]) }],
    [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }]);
  const identity = () => new Float32Array(new Matrix4().elements);
  const rig = (model: string): BodyRig => ({ model, height: 20, at: null, fittings: [],
    parts: ['skel_root', 'rhand'].map((name, i) => ({ name, parent: i ? 0 : -1,
      bindLocal: identity(), bindWorld: identity(), bbox: new Float32Array([-1, -1, -1, 1, 1, 1]) })) });
  const runtime = walkingRuntime(canvas, { ground, meta: bareMeta(), doors: [], camera, origin: [0, 0, 0], metersPerUnit: 0.1,
    typeModels: { seal: [0, 2], terrorist: [1, 3] } },
  { clips: [], table: null }, [rig('seal'), rig('terrorist'), rig('seal2'), rig('terrorist2')]);
  clean.push(() => runtime.dispose());
  return runtime;
}

describe('the Lite clips its drawn camera at the game camera\'s own near', () => {
  it('a disc map\'s record (m_near_plane 4): near 0.2 (gameCameraNear), far the map\'s own m_far_plane', () => {
    const runtime = mount(RECORD);
    runtime.step(1 / 60, performance.now());
    expect(runtime.fly.camera.near).toBeCloseTo(4 * CAMERA_CLIP_NEAR_SHARE_READING, 12);
    expect(runtime.fly.camera.far).toBe(640);
  });

  it('a map with no record keeps the Lite\'s own 1 and 10000 (no reading stands behind them, so no share)', () => {
    const runtime = mount(null);
    runtime.step(1 / 60, performance.now());
    expect(runtime.fly.camera.near).toBe(1);
    expect(runtime.fly.camera.far).toBe(10000);
  });
});
