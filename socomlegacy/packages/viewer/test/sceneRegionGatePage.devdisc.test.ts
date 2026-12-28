// @vitest-environment jsdom
// SCENE-REGION-GATE through the PAGE's own route (research 436 s10): a real walk (`WalkMode`), a real client
// (`NetClient`) and the page's own offline room (`LoopbackMatch`) on MP81 off the disc, the world built and wired as the
// page builds and wires it, ONE `RegionCull` kept across the frames as the page keeps it, each frame in `main.ts`'s
// order (the walk, the room, the camera into the world's step, the view's frame, the gate framed `if (net && gateGrid)`,
// `setRegionMask`). The gate's two words are written on a hit only, as the original's are (`FUN_005b5d40`
// D:L470272-470283, `FUN_00295b00` D:L140038-140050), so a word of the roof is carried into the hall until the hall's
// own floor rewrites it: the body is stood on the roof first, then put in the pit by the page's dev teleport's own route
// (`walk.respawn`, the room's `devTeleport`, the client's `placedAfter`: `main.ts` `teleport`). A second arm starts in
// the hall on a fresh mask; a third has no match at all (the test room before its room is made: nothing gated).
// Each arm runs on both arms of the world merge (`MERGE`, below), every assertion over every sky mesh, a merged run and
// its members alike; the sky's count is held by mesh with the merge off, by packet with it on.
// SKIPS without the disc's MP81: said, never a pass.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Layers, Mesh, type Object3D } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import { probeFloor } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { cameraFloor } from '../src/floorPick';
import { loadMap, type LoadedMap } from '../src/loadMap';
import { under } from '../src/mapMeta';
import { buildPageWorld } from '../src/matchWorld';
import { NetClient } from '../src/net/client';
import { LoopbackMatch, simMapOfLoaded } from '../src/net/loopback';
import { RegionCull } from '../src/regionCull';
import { WalkMode } from '../src/walk';
import { buildWorld } from '../src/world';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER, setWorldMerge, worldMergeOn } from '../src/worldMerge';

const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP81.ZDB')));
const SKIP = DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP81 absent -- SKIPPED, not passed';
const SKY = 'worldmodel/sky_follow=sky_follow/skyplane';
const ROOF: [number, number, number] = [1253.5, 246.1, 1231.57];
const PIT: [number, number, number] = [1280, -76.5, 1418];
const PIT_HOOK1: [number, number, number] = [1286.3, -76.3, 1877.3];
const BAY: [number, number, number] = [1226, 0, 1077];
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
afterEach(() => { vi.useRealTimers(); });

let loaded: Promise<LoadedMap> | null = null;
const mp81 = (): Promise<LoadedMap> => (loaded ??= loadMap(new FsAssetSource(DISC!), 'RUN/MP81.ZDB'));

/** MP81's sky's packets: nine, each its own draw with the world merge off. */
const SKY_PACKETS = 9;
/**
 * The world merge's two arms (XBOX-PERF piece 5 task 2, `../src/worldMerge` `setWorldMerge`; a product-track adaptation).
 * ON, the release default: a single placement's consecutive packets of one key are drawn as ONE run mesh (`PROP_RUN_DRAW`;
 * `userData.propPieces`, the packets it draws), with a MEMBER mesh a packet hung under it (`PROP_RUN_MEMBER`: on no camera
 * layer, never drawn; its `visible` is its own flag and its run's together). OFF: one mesh a packet, as before the merge.
 */
const MERGE = [true, false] as const;
const arm = (merge: boolean): string => (merge ? 'the world merge on (the release default)' : 'the world merge off (one draw a packet, as before it)');
/** Every layer: a camera of any layers. */
const ANY_CAMERA = ((): Layers => { const l = new Layers(); l.enableAll(); return l; })();
/**
 * Whether three's renderer lists `o` for a camera of `layers`, its frustum aside (three 0.186 `WebGLRenderer`
 * `projectObject`: an object not `visible` is passed over with everything under it, and one whose layers miss the camera's
 * is not listed). Not listed for `ANY_CAMERA`: drawn by no camera at all.
 */
const listed = (o: Object3D, layers: Layers): boolean => {
  for (let q: Object3D | null = o; q; q = q.parent) if (!q.visible) return false;
  return o.layers.test(layers);
};

/**
 * The page, as far as the gate goes: `match` false is the test room before its offline room is made (no `net`); the world
 * built on the world merge's arm `merge` (set for the build alone, then put back).
 */
async function page(match: boolean, merge: boolean) {
  const map = await mp81();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const was = worldMergeOn();
  setWorldMerge(merge);
  const view = ((): ReturnType<typeof buildWorld> => { try { return buildWorld(map); } finally { setWorldMerge(was); } })();
  for (const task of [...view.revealWorld, ...view.revealProps]) task();
  const world = buildPageWorld(map, {
    setNodeActive: (p, on) => { view.setNodeActive(p, on); },
    setNodeOpacity: (p, f) => { view.setNodeOpacity(p, f); },
    setNodeUvOffset: (p, u, v) => { view.setNodeUvOffset(p, u, v); },
    moveNode: (p, d) => { view.moveNode(p, d); },
    sound: () => {}, effect: () => {}, log: () => {},
  })!;
  const canvas = document.createElement('canvas');
  canvas.setPointerCapture = () => undefined; canvas.releasePointerCapture = () => undefined; canvas.hasPointerCapture = () => false;
  const fly = new FlyCamera(canvas);
  const walk = new WalkMode(fly);
  walk.setGround(map.ground, [...ROOF], world.grid);         // the page's: its world's own hull grid (`main.ts` `setGround`)
  const room = match ? new LoopbackMatch(simMapOfLoaded(map), null, { auto: false, world: () => world.world }) : null;
  const client = room ? new NetClient({ url: 'loopback:', map: 'MP81', name: 'Solo', socket: room.socket }, walk) : null;
  const regionCull = new RegionCull();                        // one for the page's life, as `main.ts`'s
  const sky: Mesh[] = [];
  view.group.traverse((o: Object3D) => { if (o instanceof Mesh && typeof o.userData.nodePath === 'string' && under(o.userData.nodePath, SKY)) sky.push(o); });
  const runs = sky.filter((m) => m.userData[PROP_RUN_DRAW] === true);
  const members = sky.filter((m) => m.userData[PROP_RUN_MEMBER] === true);
  /**
   * The sky's count on each arm. The walk above meets a merged run AND its members where it met one mesh a packet, so with
   * the merge on the meshes are not the map's count: the PACKETS are -- a run's `propPieces`, 1 for a mesh of its own; a
   * member is one of its run's packets, counted there. With it off: exactly nine meshes, none a run or a member.
   */
  const census = (): void => {
    if (!merge) {
      expect(sky.length, 'the sky\'s meshes, the merge off').toBe(SKY_PACKETS);
      expect([runs.length, members.length], 'the sky\'s runs and members, the merge off').toEqual([0, 0]);
      return;
    }
    const packets = sky.filter((m) => m.userData[PROP_RUN_MEMBER] !== true).reduce((n, m) => n + ((m.userData.propPieces as number | undefined) ?? 1), 0);
    expect(packets, 'the sky\'s packets, the merge on').toBe(SKY_PACKETS);
    expect(runs.length, 'a sky run, the merge on').toBeGreaterThan(0);
    // Each member hangs under a sky run, one a packet of it, and is on no camera's layer: the meshes past the packets are the runs.
    expect(members.every((m) => runs.includes(m.parent as Mesh)), 'every member under a sky run').toBe(true);
    expect(members.length, 'members, one a run\'s packet').toBe(runs.reduce((n, r) => n + (r.userData.propPieces as number), 0));
    expect(members.filter((m) => listed(m, ANY_CAMERA)).length, 'members any camera lists').toBe(0);
  };
  /** One frame in `main.ts`'s order (about :2340-2391). */
  const frame = async (): Promise<void> => {
    const dt = 1 / 60;
    vi.advanceTimersByTime(1000 / 60); await flush();
    fly.update(dt);
    walk.frame(dt);
    room?.step(); await flush();
    fly.camera.updateMatrixWorld();
    world.world.setCamera(fly.camera.position.toArray(), fly.camera.matrixWorld.elements);
    world.world.step(dt);
    view.frame(fly.camera, dt);
    const net = client, gateGrid = walk.grid();
    if (net && gateGrid) {
      regionCull.frame(gateGrid, { viewed: walk.feet(), eye: walk.lookAim()?.eye ?? null, spectator: net.role === 'spectator', bodies: [] });
    }
    view.setRegionMask(net && gateGrid ? regionCull.mask : null);
  };
  const frames = async (n: number): Promise<void> => { for (let i = 0; i < n; i++) await frame(); };
  /** `main.ts`'s `teleport`: the walk's mover stood at the feet, the room's body too, the predictions before it forgotten. */
  const teleport = (at: readonly [number, number, number], yaw = Math.PI): void => {
    expect(walk.mode(), 'the walk camera').toBe('walk');
    const body = room && client ? room.room.player(client.id) : undefined;
    if (room) expect(body, 'the room\'s body for the page\'s seat').toBeTruthy();
    expect(walk.respawn(at, yaw)).toBe(true);
    if (room && client) room.room.devTeleport(client.id, at[0], at[1], at[2], yaw);
    client?.placedAfter();
  };
  /** What the gate read this frame, for the failure's message. */
  const read = (): string => {
    const feet = walk.feet(), eye = walk.lookAim()?.eye ?? null, grid = walk.grid();
    const f = feet && grid ? probeFloor(grid, feet[0], feet[1], feet[2]) : null;
    const e = eye && grid ? cameraFloor(grid, eye[0], eye[1], eye[2]) : null;
    const hex = (n: number): string => `0x${(n >>> 0).toString(16)}`;
    return `role ${client?.role ?? 'no client'}; grid ${grid ? 'set' : 'null'}; feet ${feet?.map((v) => v.toFixed(1))} floor ${f ? `${f.y.toFixed(1)} ${hex(f.poly.region)} ${f.poly.path}` : 'MISS'}; `
      + `eye ${eye?.map((v) => v.toFixed(1))} floor ${e ? `${e.y.toFixed(1)} ${hex(e.poly.region)} ${e.poly.path}` : 'MISS'}; words floor ${hex(regionCull.floor)} eye ${hex(regionCull.eyeRegion)} mask ${hex(regionCull.mask)}`;
  };
  const skyDrawn = (): boolean[] => sky.map((m) => m.visible);
  /** Every sky mesh, a run and its members alike, at `v`: what `skyDrawn` is compared with. */
  const allSky = (v: boolean): boolean[] => new Array(sky.length).fill(v);
  /**
   * Each sky run, the mesh the renderer draws (a member's `visible` is read through its run's): its own `visible`, and
   * whether a camera of `layers` lists it.
   */
  const runsDrawn = (layers: Layers): [boolean, boolean][] => runs.map((r) => [r.visible, listed(r, layers)]);
  return { walk, client, room, regionCull, sky, runs, camera: fly.camera, census, frames, teleport, read, skyDrawn, allSky, runsDrawn, dispose: () => { room?.stop(); view.dispose(); } };
}

for (const merge of MERGE) describe.skipIf(!DISC)(`SCENE-REGION-GATE through the page's route, MP81, ${arm(merge)}${SKIP}`, () => {
  it('a match: the body on the roof draws the sky; teleported into the pit, under hook 1 and into the bay it does not; back on the roof it does', async () => {
    const p = await page(true, merge);
    try {
      p.census();                                            // nine meshes with the merge off; nine packets with it on
      await p.frames(150);                                   // the welcome, the round's start, the seat spawned
      expect(p.client!.role, 'the page\'s seat is a player').toBe('player');
      if (p.walk.mode() !== 'walk') p.walk.setMode('walk');
      p.teleport(ROOF, 0);
      await p.frames(4);
      expect(p.regionCull.mask >>> 0, `on the roof: ${p.read()}`).toBe(0x1f);
      expect(p.skyDrawn(), `on the roof: ${p.read()}`).toEqual(p.allSky(true));
      expect(p.runsDrawn(p.camera.layers), `each sky run: shown, on the page camera's list; on the roof: ${p.read()}`).toEqual(p.runs.map(() => [true, true]));
      for (const [name, at, mask] of [['the pit', PIT, 0x3b], ['the pit under hook 1', PIT_HOOK1, 0x3b], ['the hook-3 bay', BAY, 0x1b]] as const) {
        p.teleport(at);
        await p.frames(4);
        expect(p.regionCull.mask >>> 0, `${name}: ${p.read()}`).toBe(mask);
        expect(p.skyDrawn(), `${name}: ${p.read()}`).toEqual(p.allSky(false));
        expect(p.runsDrawn(ANY_CAMERA), `each sky run: shown, listed by any camera; ${name}: ${p.read()}`).toEqual(p.runs.map(() => [false, false]));
      }
      p.teleport(ROOF, 0);
      await p.frames(4);
      expect(p.skyDrawn(), `back on the roof: ${p.read()}`).toEqual(p.allSky(true));
      expect(p.runsDrawn(p.camera.layers), `each sky run: shown, on the page camera's list; back on the roof: ${p.read()}`).toEqual(p.runs.map(() => [true, true]));
    } finally { p.dispose(); }
  }, 240_000);

  it('a match that starts in the hall, on a fresh mask: the sky is never drawn from the pit', async () => {
    const p = await page(true, merge);
    try {
      p.census();
      await p.frames(150);
      if (p.walk.mode() !== 'walk') p.walk.setMode('walk');
      p.regionCull.reset();                                  // the words the page holds at a map's load (`main.ts` :2975)
      p.teleport(PIT);
      await p.frames(4);
      expect(p.regionCull.mask >>> 0, `the pit, a fresh mask: ${p.read()}`).toBe(0x3b);
      expect(p.skyDrawn(), `the pit, a fresh mask: ${p.read()}`).toEqual(p.allSky(false));
      expect(p.runsDrawn(ANY_CAMERA), `each sky run: shown, listed by any camera; the pit, a fresh mask: ${p.read()}`).toEqual(p.runs.map(() => [false, false]));
    } finally { p.dispose(); }
  }, 240_000);

  it('no match (the test room before its room is made, or under &nomatch): no mask is framed and the sky stays drawn in the pit', async () => {
    const p = await page(false, merge);
    try {
      p.census();
      await p.frames(4);
      if (p.walk.mode() !== 'walk') p.walk.setMode('walk');
      p.teleport(PIT);
      await p.frames(4);
      expect(p.skyDrawn(), `no match, the pit: ${p.read()}`).toEqual(p.allSky(true));
      expect(p.runsDrawn(p.camera.layers), `each sky run: shown, on the page camera's list; no match, the pit: ${p.read()}`).toEqual(p.runs.map(() => [true, true]));
      expect(p.regionCull.mask >>> 0).toBe(1);               // never framed: the constructor's word
    } finally { p.dispose(); }
  }, 240_000);
});
