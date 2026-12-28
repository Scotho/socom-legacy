// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { segmentHit, segmentHits, type Grid, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import type { CameraParams } from '@s2u/scene';
import { CAMERA_CLIP_NEAR_SHARE_READING, FlyCamera, gameCameraNear } from '../src/camera';
import { pinnedMatchSocket } from '../src/connectHost';
import { blankLibraryMap } from '../src/forge/matchMap';
import type { GameLobbyHandOff } from '../src/gameLobbyHost';
import type { LoadedMap } from '../src/loadMap';
import { mountMatch, type MatchRenderer, type MatchWindow } from '../src/matchMount';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import { groundGrid, isCameraClassSurface, STANCE } from '../src/mover';
import { GAME_ASPECT, isPeekCameraSurface, nearRectCorners, PlayerCamera, type Vec3 } from '../src/playerCamera';
import { simMapFromBytes } from '../src/simMap';

/**
 * C110's rendered check (PC 3, 2026-12-16, a real GPU; CAM-C1-RENDER-PC3, private): with the drawn camera the game's eye
 * (CAMERA C1), the port drew the OUTSIDE through Crossroads' arcade leg at the original's own logged poses (N2, W2, T1),
 * where the original's frame draws the leg solid. The eye is right (within 0.04 of the original's at T1); the clip is not:
 * the port clips the drawn camera at the map's `m_near_plane` 4, and the leg, 0.73 from the eye, is nearer than that at
 * the frame's edge.
 *
 * The original's camera update (`FUN_00294070`; r0004 `FUN_00295600`) builds two nears from `m_near_plane` (+0xE8): the
 * frame's view-to-clip at 4 (D:L138947-138955, D4:L146820) and the camera's own world-to-clip at 0.05 x `m_near_plane`
 * (D:L138915, D:L138957-138976; D4:L146788, D4:L146830), with its clip set's near point 0.2 ahead of the eye
 * (D:L139059-139077; D4:L146932-146947). Which one the VU1 microcode clips drawn polygons at is not read (microcode); the
 * captured frames draw the leg solid where a 4 clip would cut it and a 0.2 clip would not. Reading, pending review.
 *
 * Held here headless, on the disc's MP72 (the fixture): at the original's own eye and look target (CAM-SEETHROUGH-r0004,
 * a capture of r0004, unreviewed: the per-frame camera `+0xd8` and `+0x38`), the near rectangle at the near the page's
 * drawn camera clips at (`gameCameraNear` of the map's `m_near_plane`, which the page gives `FlyCamera.setClipPlanes`)
 * must meet no camera face, at the game's frame and at 16:9 -- the original draws no cut there.
 *
 * Who takes it (the main controller's R2849 (4) / R2851 (1), 2026-12-16): the share is no rule of `setClipPlanes`, which
 * reaches every caller, but the near the callers that draw the game's own camera pass -- the match page and the test room
 * here, the Lite in `xboxClipNear.test.ts`; the forge's floor scenes keep their 4 (`forgeFloorClipNear.test.ts`).
 */
const MP72 = fixture('RUN/MP72.ZDB');
const TYPE_ONE_CLEAR = 2.75;

/** The original's camera at its logged frames: CAM-SEETHROUGH-r0004 `logs/<run>.tsv`, the row at `fc`. */
const LOGGED: { id: string; eye: Vec3; target: Vec3 }[] = [
  { id: 'N2-f68561', eye: [1431.5878, 66.5791, 1723.3754], target: [1450.8903, 63.3369, 1717.7751] },
  { id: 'W2-f54361', eye: [1359.1937, 67.0824, 1810.2166], target: [1353.7958, 63.2489, 1787.0763] },
  { id: 'T1-f54289', eye: [1359.1937, 68.2066, 1823.8538], target: [1352.7561, 63.9883, 1798.5187] },
];

const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

/** The near rectangle's corners at a clip distance `near` (the map's 4-unit rectangle scaled toward the eye). */
function cornersAt(eye: Vec3, target: Vec3, near: number, aspect: number): Vec3[] {
  return (nearRectCorners(eye, target, aspect) ?? []).map((c) => [
    eye[0] + (c[0] - eye[0]) * (near / 4), eye[1] + (c[1] - eye[1]) * (near / 4), eye[2] + (c[2] - eye[2]) * (near / 4),
  ] as Vec3);
}

/** The deepest a corner of that rectangle lies past the first camera face toward it (0: none), and the face's path. */
function cut(grid: Grid, eye: Vec3, target: Vec3, near: number, aspect: number, accept: (p: WorldPoly) => boolean): { depth: number; face: string } {
  let depth = 0, face = '';
  for (const corner of cornersAt(eye, target, near, aspect)) {
    const h = segmentHit(grid, eye, corner, accept);
    if (!h || h.t <= 0.001 || (h.poly.cameratype === 1 && Math.hypot(...sub(h.point, target)) <= TYPE_ONE_CLEAR)) continue;
    const sign = dot(sub(eye, h.point), h.normal) >= 0 ? 1 : -1;
    const pen = dot(sub(corner, h.point), h.normal) * sign;
    if (pen < 0 && -pen > depth) { depth = -pen; face = h.poly.path; }
  }
  return { depth, face };
}

/** The near the page's drawn camera clips at for a map whose `m_near_plane` is `mapNear` (what the page passes). */
function pageNear(mapNear: number): number {
  const fly = new FlyCamera(document.createElement('canvas'));
  fly.setClipPlanes(gameCameraNear(mapNear), 4000);
  return fly.camera.near;
}

describe.skipIf(!MP72)(`the drawn camera's clip near at Crossroads' arcade, the original's logged frames${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const grid = (): Grid => groundGrid(simMapFromBytes(MP72!, 'RUN/MP72.ZDB').ground!);

  it('control: at the map\'s m_near_plane 4 the near rectangle cuts the arcade leg at N2, W2 and T1 (what the port drew, and the original did not)', () => {
    const g = grid();
    for (const f of LOGGED) {
      const c = cut(g, f.eye, f.target, 4, GAME_ASPECT, isCameraClassSurface);
      expect(c.depth, `${f.id}: cut at 4`).toBeGreaterThan(0);
      expect(c.face, f.id).toContain('b1_wc05');
    }
  });

  it('at the near the page clips its drawn camera at (the map\'s m_near_plane 4 given), the original\'s frames show no cut: the game\'s frame and 16:9', () => {
    const g = grid(), near = pageNear(4);
    const lines: string[] = [];
    for (const f of LOGGED) {
      for (const aspect of [GAME_ASPECT, 16 / 9]) {
        const c = cut(g, f.eye, f.target, near, aspect, isCameraClassSurface);
        lines.push(`${f.id} aspect ${aspect.toFixed(3)} near ${near}: depth ${c.depth.toFixed(3)} ${c.face}`);
        expect(c.depth, `${f.id} at ${aspect.toFixed(3)}, near ${near}: ${c.face}`).toBe(0);
      }
    }
    console.log(`CLIP-NEAR logged frames\n${lines.join('\n')}`);
  });

  it('S05 and S07 are NOT the clip: there the pass\'s own 0.75 minimum puts the eye past the face the leaned target is against', () => {
    // C1-SWEEP-MERGED-2026-12-15.json's S05 (the warehouse's exterior wall, pitch +30) and S07 (di_bulk10, pitch -30), both
    // leaning left, where PC 3 saw the head's wall vanish and a face fill the view. The port's camera at the sweep's own pose,
    // fully leaned: the leaned look target stands a few tenths off the face, the pass's hit lies within 1.5 of it, so the
    // eye is put at the 0.75 minimum (`FUN_0029bf70`; `lui $v0,0x3f40` at 0x29cab0, research 180 s2.3), past the face. No
    // clip near helps an eye past a face: recorded, the class pinned, the drawn camera the game's (CAMERA C1). Since
    // CAM-LEAN-WALL-PC1 (research 90 s10.6): this is the port AT THE SWEEP'S POSE, a lean the original would have moved
    // (LEAN-POSE), so it is no claim about the original's picture there; at the capture's own reached state the port's
    // camera places the original's eye (`cameraPassCaptureLeanWall.test.ts`). The original's S05 frame beside the head's
    // still at this unmoved pose compares two poses: no parity evidence.
    const g = grid(), near = pageNear(4);
    for (const [id, feet, yaw, pitch, face] of [
      ['S05', [580.9993636067709, 13.812431335449219, 1464.0294189453125], 330, 30, 'di_extwalls_wh'],
      ['S07', [408.2140763346354, 46.15924721184729, 1462.99462890625], 30, -30, 'di_bulk10'],
    ] as [string, Vec3, number, number, string][]) {
      const cam = new PlayerCamera(g);
      cam.peek = -1;
      for (let i = 0; i < 4; i++) cam.tick(feet, yaw, pitch, STANCE.stand.rootY);
      const v = cam.view(1);
      const front = segmentHits(g, v.target, v.eye, isPeekCameraSurface, undefined, true).filter((h) => h.t > 0.001 && h.t < 0.999);
      const atPage = cut(g, v.eye, v.target, near, GAME_ASPECT, isPeekCameraSurface);
      console.log(`CLIP-NEAR ${id}: eye ${v.eye.map((n) => n.toFixed(2)).join(',')} ${Math.hypot(...sub(v.eye, v.target)).toFixed(3)} from the target; past ${front.map((h) => `${h.poly.path} t ${h.t.toFixed(3)}`).join(' | ')}; the corners at ${near}: depth ${atPage.depth.toFixed(3)}`);
      expect(Math.hypot(...sub(v.eye, v.target)), `${id}: the eye at the pass's minimum`).toBeCloseTo(0.75, 6);
      expect(front.map((h) => h.poly.path).some((p) => p.includes(face)), `${id}: the eye past ${face}, entered from its front`).toBe(true);
      expect(v.eye).toEqual(v.aim.eye);
    }
  });
});

describe('who clips at the game camera\'s near: the callers that draw the game\'s own camera, not setClipPlanes', () => {
  afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

  it('setClipPlanes applies no share: the near it is given is the near it clips at; before any call, the map\'s 4', () => {
    const fly = new FlyCamera(document.createElement('canvas'));
    expect(fly.camera.near).toBe(4);
    fly.setClipPlanes(4, 2000);
    expect(fly.camera.near).toBe(4);
    fly.setClipPlanes(1, 10000);
    expect(fly.camera.near).toBe(1);
  });

  it('gameCameraNear: the map\'s m_near_plane times CAMERA_CLIP_NEAR_SHARE_READING (0.2 for the 4 every disc map carries)', () => {
    expect(CAMERA_CLIP_NEAR_SHARE_READING).toBe(0.05);
    expect(gameCameraNear(4)).toBeCloseTo(0.2, 12);
  });

  /** A synthetic `cameras/camera` record: MP2's near / MID / far (4 / 640 / 640, `cameraParamsDisc.test.ts`'s census). */
  const RECORD: CameraParams = { fogColor: [0.18, 0.18, 0.23], fogNear: 300, fogFar: 590, fogTop: 0, fogBottom: 0, fogEnabled: true,
    fogAltitude: false, fogDirectional: false, nearPlane: 4, farPlane: 640, mid: 640, hfov: 0.6, vfov: 0.45 };

  /** The match page (`mountMatch`) on `map`, mounted as `forgeAgentPlayMount.test.ts` mounts it: the camera's near once the map is in. */
  async function matchNear(map: LoadedMap): Promise<{ near: number; given: number[] }> {
    const clip = vi.spyOn(FlyCamera.prototype, 'setClipPlanes');
    const source = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike;
    const idle: NetWalk = { setNetTap: () => undefined, respawn: () => false, nudge: () => undefined, setLocked: () => undefined };
    const client = new NetClient({ url: 'loopback:', map: 'MP2', name: 'fixture', socket: () => source }, idle);
    const welcome = { type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'fixture',
      players: [], rules: 'classic', round: 1, rounds: 11, ghost: false } as unknown as ServerEvent;
    source.onopen?.({}); source.onmessage?.({ data: JSON.stringify(welcome) });
    const handOff: GameLobbyHandOff = { mediusWorldId: 0, gameName: 'CLIP', mission: 'MP2', lateJoiner: false, client,
      pinned: pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false),
      ticket: '', held: true, welcome: welcome as GameLobbyHandOff['welcome'], roundStart: null };
    const frames = new Map<number, FrameRequestCallback>(); let next = 0;
    const win: MatchWindow = { requestAnimationFrame: (cb) => { frames.set(++next, cb); return next; },
      cancelAnimationFrame: (id) => { frames.delete(id); }, addEventListener: () => undefined, removeEventListener: () => undefined,
      navigator: { getGamepads: () => [] } };
    const renderer = { backend: 'webgpu', render: () => undefined, resize: () => undefined, setClearColor: () => undefined,
      renderer: { autoClear: true, getDrawingBufferSize: (v: { x: number; y: number }) => { v.x = 640; v.y = 448; return v; }, render: () => undefined } } as unknown as MatchRenderer;
    const match = mountMatch(document.body, { client, events: [welcome], handOff, holds: () => undefined,
      assets: Promise.resolve({ map, clips: null }), renderer: async () => renderer, win });
    await new Promise((r) => setTimeout(r, 0));
    expect(clip).toHaveBeenCalled();
    const fly = clip.mock.contexts.at(-1) as FlyCamera;
    const out = { near: fly.camera.near, given: clip.mock.calls.map((c) => c[0]) };
    match.close();
    return out;
  }

  it('the match page (matchMount) clips its drawn camera at 0.2: a map with its record, and a map with none (the 4 every disc map carries)', async () => {
    const withRecord = await matchNear({ ...blankLibraryMap('MP2', 1200), camera: RECORD } as LoadedMap);
    expect(withRecord.near).toBeCloseTo(4 * CAMERA_CLIP_NEAR_SHARE_READING, 12);
    expect(withRecord.given.at(-1)).toBeCloseTo(4 * CAMERA_CLIP_NEAR_SHARE_READING, 12);   // the page passes it: no rule in the method
    const without = await matchNear(blankLibraryMap('MP2', 1200));
    expect(without.near).toBeCloseTo(4 * CAMERA_CLIP_NEAR_SHARE_READING, 12);
  });

  it('the test room (main.ts) passes gameCameraNear of the map\'s near (the page is no module a test mounts: its source)', () => {
    const main = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/main.ts'), 'utf8');
    const calls = main.match(/fly\.setClipPlanes\([^\n]*/g) ?? [];
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('fly.setClipPlanes(gameCameraNear(map.camera?.nearPlane ?? 4), ');
  });
});
