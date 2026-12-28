// @vitest-environment node
// SCENE-REGION-GATE on Xbox Lite (research 436 s10; reading, pending review). The Lite page holds no `RegionCull` and
// its own renderer (`xboxPrototype/raw`) never builds `../src/world`'s view: it draws `prototypeDraws`' list through
// `worldPlacement`s fed by the adapter's journal (`walkingWorld`, `worldFrame`). The same gate, by the same rule
// (`../src/regionCull` `sceneChainDrawn`) and the same mask (`RegionCull`), carried along that path:
// - the adapter frames the mask as the pages do -- for a live body walking in a match -- and journals it when it changes;
// - a draw under a gated held node carries that node's chain of flag words (`WorldPlacementSpec.gates`);
// - a placement the mask refuses is not drawn (a lone draw invisible, an instance at the zero matrix), and drawn again.
// The Three comparison path (`xboxPrototype/reference`) hands the journal's mask to `WorldView.setRegionMask`, which
// `sceneRegionGate.test.ts` and its dev-disc twin hold. The dev-disc block SKIPS without MP81, M72 and MP6: said, not passed.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BufferAttribute, BufferGeometry, DoubleSide, FrontSide, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Vector3, type Object3D,
} from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import type { LoadedBody } from '../src/body';
import { loadMap, type LoadedMap } from '../src/loadMap';
import { under } from '../src/mapMeta';
import { packGround } from '../src/mover';
import type { NetClient } from '../src/net/client';
import { bareMeta } from '../src/worldState';
import { prototypeDraws, type PrototypeDraw } from '../src/xboxPrototype/model';
import { walkingWorld, type WalkingWorldDeps } from '../src/xboxPrototype/walkingWorld';
import { worldChanges, worldFrame, type WorldOperation } from '../src/xboxPrototype/worldFrame';
import { worldPlacement } from '../src/xboxPrototype/worldPlacement';

const SKY = 'worldmodel/sky_follow=sky_follow/skyplane';
/** MP81's sky's chain, the world's root down to `skyplane` (`sceneRegionGate.devdisc.test.ts` reads it off the disc). */
const CHAIN = [0x80000051, 0x80804051, 0x80800051, 0x82040051];
const PIT = 0x3a, ROOF = 0x1e;
const at = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const region = (value: number | null): WorldOperation => ({ kind: 'region', path: '', serial: 1, value });
const member = (matrices: Float32Array, i: number): number[] => Array.from(matrices.subarray(i * 16, (i + 1) * 16));
const ZERO = new Array(16).fill(0);

describe('Xbox Lite, SCENE-REGION-GATE: the journal carries the camera\'s mask', () => {
  it('one operation, the latest write only; null when the adapter framed none', () => {
    const journal = worldFrame(), changes = worldChanges();
    journal.region(PIT | 1);
    journal.region(ROOF | 1);
    expect(changes.take(journal.frame).map((op) => [op.kind, op.value])).toEqual([['region', ROOF | 1]]);
    journal.region(null);
    expect(changes.take(journal.frame).map((op) => [op.kind, op.value])).toEqual([['region', null]]);
    expect(changes.take(journal.frame)).toEqual([]);
  });
});

describe('Xbox Lite, SCENE-REGION-GATE: a placement the mask refuses is not drawn (`worldPlacement`)', () => {
  it('an instanced draw: the members under the gated node go to the zero matrix, the member elsewhere stays', () => {
    const rest = Float32Array.from([...at(10, 0, 0), ...at(20, 0, 0), ...at(30, 0, 0)]);
    const placed = worldPlacement({ paths: [`${SKY}/a`, 'worldmodel/b', `${SKY}/c`], matrices: rest, alternate: false, gates: [CHAIN, undefined, CHAIN] });
    expect(placed.apply([region(PIT | 1)])).toBe(true);
    expect([member(placed.matrices, 0), member(placed.matrices, 1), member(placed.matrices, 2)]).toEqual([ZERO, at(20, 0, 0), ZERO]);
    expect(placed.visible).toBe(true);
    expect(placed.apply([region(PIT | 1)])).toBe(false);                 // the same mask: nothing to upload
    expect(placed.apply([region(ROOF | 1)])).toBe(true);
    expect(member(placed.matrices, 0)).toEqual(at(10, 0, 0));
    expect(member(placed.matrices, 2)).toEqual(at(30, 0, 0));
    placed.apply([region(1)]);
    expect(member(placed.matrices, 0)).toEqual(ZERO);
    expect(placed.apply([region(null)])).toBe(true);                     // no mask framed: nothing gated
    expect(member(placed.matrices, 0)).toEqual(at(10, 0, 0));
  });

  it('a refused member keeps its moves and its own switch: it comes back where the journal last put it, if the world still draws it', () => {
    const placed = worldPlacement({ paths: [SKY], matrices: Float32Array.from(at(0, 0, 0)), alternate: false, gates: [CHAIN] });
    placed.apply([region(PIT | 1)]);
    expect(placed.visible).toBe(false);                                 // every member refused: the draw is skipped
    placed.apply([{ kind: 'move', path: SKY, serial: 2, value: Float32Array.from(at(1, 2, 3)) }]);
    expect(member(placed.matrices, 0)).toEqual(ZERO);
    placed.apply([region(ROOF | 1)]);
    expect(member(placed.matrices, 0)).toEqual(at(1, 2, 3));
    expect(placed.visible).toBe(true);
    placed.apply([{ kind: 'visible', path: SKY, serial: 3, value: false }, region(PIT | 1), region(ROOF | 1)]);
    expect([placed.visible, member(placed.matrices, 0)]).toEqual([false, ZERO]);   // the world's state still has it off
    placed.apply([region(PIT | 1), { kind: 'visible', path: SKY, serial: 4, value: true }]);
    expect([placed.visible, member(placed.matrices, 0)]).toEqual([false, ZERO]);   // the gate still refuses it
    placed.apply([region(ROOF | 1)]);
    expect([placed.visible, member(placed.matrices, 0)]).toEqual([true, at(1, 2, 3)]);
  });

  it('a lone draw (a world chunk under the held node): invisible while refused, and the world\'s own switch kept', () => {
    const placed = worldPlacement({ movePath: SKY, path: `${SKY}/clouds`, model: new Matrix4(), alternate: false, gates: [CHAIN] });
    placed.apply([region(PIT | 1)]);
    expect(placed.visible).toBe(false);
    placed.apply([region(ROOF | 1)]);
    expect(placed.visible).toBe(true);
    placed.apply([{ kind: 'visible', path: SKY, serial: 2, value: false }, region(PIT | 1), region(ROOF | 1)]);
    expect(placed.visible).toBe(false);
    placed.apply([{ kind: 'visible', path: SKY, serial: 3, value: true }]);
    expect(placed.visible).toBe(true);
  });

  it('a placement under no gated node: no mask touches it, and it keeps no gate state (the payload count is as before)', () => {
    const rest = Float32Array.from([...at(10, 0, 0), ...at(20, 0, 0)]);
    const placed = worldPlacement({ paths: ['worldmodel/a', 'worldmodel/b'], matrices: rest, alternate: false });
    expect(placed.cpuPayloadBytes).toBe(3 * rest.byteLength + 2);       // base, now, matrices, and a hidden byte a member
    expect(placed.apply([region(1), region(PIT | 1), region(null)])).toBe(false);
    expect([member(placed.matrices, 0), member(placed.matrices, 1), placed.visible]).toEqual([at(10, 0, 0), at(20, 0, 0), true]);
    const lone = worldPlacement({ path: 'worldmodel/wall', alternate: false });
    lone.apply([region(1)]);
    expect(lone.visible).toBe(true);
  });
});

const tri = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: null, uvs: new Float32Array(6), indices: new Uint32Array([0, 1, 2]),
  textureName: null, fog: false, lit: false, order: 0, alternate: false, scroll: null };
const NO_BODY = { parts: [], subMeshes: [], fittings: [], at: null } as unknown as LoadedBody;
const synthetic = (gated: boolean): LoadedMap => ({ origin: [0, 0, 0], textureFlags: {},
  world: [{ ...tri, order: 1 }, { ...tri, order: 2, movePath: SKY }],
  props: [
    { parts: [{ ...tri, order: 3 }], matrices: Float32Array.from(at(0, 0, 0)), paths: [SKY], facade: 0, order: 3, alternate: false },
    { parts: [{ ...tri, order: 4 }], matrices: Float32Array.from([...at(1, 0, 0), ...at(2, 0, 0), ...at(3, 0, 0)]), paths: [`${SKY}/a`, 'worldmodel/b', `${SKY}/c`], facade: 0, order: 4, alternate: false },
    { parts: [{ ...tri, order: 5 }], matrices: Float32Array.from(at(9, 0, 0)), paths: ['worldmodel/crate=crate'], facade: 0, order: 5, alternate: false },
  ],
  meta: { motion: { scrolled: [], translated: [SKY], frames: new Map(), ...(gated ? { regionGated: [{ path: SKY, flags: CHAIN }] } : {}) } },
} as unknown as LoadedMap);

describe('Xbox Lite, SCENE-REGION-GATE: the draws carry their gated node\'s chain (`prototypeDraws`)', () => {
  it('a world chunk, a lone placement and each member of a shared draw under the gated node; nothing else', () => {
    const byOrder = new Map(prototypeDraws(synthetic(true), NO_BODY).map((d) => [d.order, d.world]));
    expect(byOrder.get(2)?.gates).toEqual([CHAIN]);
    expect(byOrder.get(3)?.gates).toEqual([CHAIN]);
    expect(byOrder.get(4)?.gates).toEqual([CHAIN, undefined, CHAIN]);
    expect('gates' in byOrder.get(1)!).toBe(false);
    expect('gates' in byOrder.get(5)!).toBe(false);
  });
  it('a map with no gated held node: no draw carries one', () => {
    expect(prototypeDraws(synthetic(false), NO_BODY).filter((d) => d.world && 'gates' in d.world)).toEqual([]);
  });
});

/** Two floors over one cell: y 0 of region word `PIT`, y 100 of `ROOF` (`regionCull.test.ts`'s world). */
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
const floorAt = (y: number, word: number): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/floor', region: word, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-200, y, -200, 200, y, -200, 200, y, 200, -200, y, 200]),
});
/** The Lite adapter over a hull and a walker's state; the journal's region writes since the last call. */
function adapter(map: WalkingWorldDeps['map'], grid: NonNullable<ReturnType<WalkingWorldDeps['walk']['grid']>>) {
  const state = { feet: [0, 0, 0] as [number, number, number], walking: true, inMatch: true };
  // A client not yet open: the door and gate pages ask it nothing; the adapter's framing asks only that there is one.
  const client = { state: 'closed', setWorld() { /* the adapter lends its world; nothing to follow here */ } } as unknown as NetClient;
  const world = walkingWorld({ map,
    walk: { gridOfGround: () => grid, grid: () => (state.walking ? grid : null), feet: () => state.feet, fireAim: () => null,
      mode: () => (state.walking ? 'walk' : 'fly'), isDead: () => false, isLocked: () => false, actionGateShut: () => false, traversal: () => null },
    client: () => (state.inMatch ? client : null), enabled: () => true, sound: () => null });
  const changes = worldChanges(), camera = new PerspectiveCamera();
  const step = (eyeOver = 18): (number | null)[] => {
    camera.position.set(state.feet[0], state.feet[1] + eyeOver, state.feet[2]);
    world.step(1 / 60, camera);
    return changes.take(world.frame).flatMap((op) => (op.kind === 'region' ? [op.value] : []));
  };
  return { state, step, dispose: () => world.dispose() };
}

describe('Xbox Lite, SCENE-REGION-GATE: the adapter frames the mask as the pages do (`walkingWorld`)', () => {
  const polys = [floorAt(0, PIT), floorAt(100, ROOF)];
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  const grid = buildGrid(PARAMS, [], [], polys, owners);
  const map = { meta: bareMeta('SYN'), ground: packGround(PARAMS, polys, owners) };

  it('a body walking in a match: the floor\'s word, bit 0 and the eye\'s floor\'s word -- journalled when it changes, not every frame', () => {
    const a = adapter(map, grid);
    try {
      expect(a.step()).toEqual([PIT | 1]);
      expect(a.step()).toEqual([]);
      a.state.feet = [0, 100, 0];
      expect(a.step()).toEqual([ROOF | 1]);
      a.state.feet = [0, 0, 0];
      expect(a.step()).toEqual([PIT | 1]);
    } finally { a.dispose(); }
  });

  it('no match, or no body walking: no mask framed (null), so nothing is gated', () => {
    const a = adapter(map, grid);
    try {
      expect(a.step()).toEqual([PIT | 1]);
      a.state.walking = false;
      expect(a.step()).toEqual([null]);
      expect(a.step()).toEqual([]);
      a.state.walking = true;
      expect(a.step()).toEqual([PIT | 1]);
      a.state.inMatch = false;
      expect(a.step()).toEqual([null]);
    } finally { a.dispose(); }
    const never = adapter(map, grid);
    try { never.state.inMatch = false; expect(never.step()).toEqual([null]); } finally { never.dispose(); }
  });
});

const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && ['MP81', 'M72', 'MP6'].every((s) => existsSync(join(d, `RUN/${s}.ZDB`))));
const SKIP = DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP81, M72 and MP6 absent -- SKIPPED, not passed';
const rawPaths = (d: PrototypeDraw): (string | undefined)[] => [...(d.world?.paths ?? []), d.world?.path, d.world?.movePath];
const rawSky = (d: PrototypeDraw): boolean => rawPaths(d).some((p) => !!p && under(p, SKY));

/**
 * The raw renderer's frame over its draws, as `xboxPrototype/raw.ts` issues it: a placement a draw (`placementFor`), the
 * journal's operations applied (`placement.apply`), an invisible draw and a zero-matrix member skipped, the list ordered
 * by (blended, `order`, upload order) (`batchOrder`), `depthFunc(LEQUAL)`, `depthMask(state.depthWrite)`. `nearer`: view
 * rays on which a sky chunk stands nearer the eye than every depth-writing draw of the world on the ray. `fault`: rays
 * the frame resolves to the sky while depth-writing world geometry lies on them. `sky`: the sky's members drawn.
 */
function rawFrame(map: LoadedMap, draws: readonly PrototypeDraw[], pose: { eye: readonly number[]; pitch: number; yaw: number }, mask: number | null): { sky: number; nearer: number; fault: number } {
  const camera = new PerspectiveCamera(49, 640 / 448, map.camera?.nearPlane ?? 4, map.camera?.farPlane ?? 10000);
  camera.position.set(pose.eye[0]!, pose.eye[1]!, pose.eye[2]!);
  camera.rotation.set((pose.pitch * Math.PI) / 180, (pose.yaw * Math.PI) / 180, 0, 'YXZ');
  camera.updateMatrixWorld();
  // the journal of one frame: the sky held at eye - 220 x the camera's up (`xboxSkyFollow.test.ts` holds that hold), the mask
  const rest = map.meta!.motion!.frames.get(SKY)!.world;
  const to = camera.position.clone().addScaledVector(new Vector3().setFromMatrixColumn(camera.matrixWorld, 1), -220);
  const journal = worldFrame();
  journal.move(SKY, new Matrix4().makeTranslation(to.x - rest[12]!, to.y - rest[13]!, to.z - rest[14]!).elements);
  journal.region(mask);
  const operations = worldChanges().take(journal.frame);
  const meshes: Mesh[] = [];
  const facts = new Map<Object3D, { sky: boolean; transparent: boolean; order: number; ordinal: number; depthWrite: boolean }>();
  let sky = 0;
  draws.forEach((d, ordinal) => {
    if (d.actor || d.weapon || d.objectModel || d.facade || !d.world) return;
    const placed = worldPlacement(d.instances ? { ...d.world, matrices: d.instances } : { ...d.world, model: d.model });
    placed.apply(operations);
    if (!placed.visible) return;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(d.positions, 3));
    geometry.setIndex(new BufferAttribute(d.indices, 1));
    const material = new MeshBasicMaterial({ side: d.spec.cull ? FrontSide : DoubleSide });
    for (let i = 0; i < (d.instances ? d.instances.length / 16 : 1); i++) {
      const own = d.instances ? new Matrix4().fromArray(placed.matrices, i * 16) : null;
      if (own && own.elements.every((v) => v === 0)) continue;
      const mesh = new Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      mesh.matrixWorld.copy(d.model);
      if (own) mesh.matrixWorld.multiply(own);
      meshes.push(mesh);
      facts.set(mesh, { sky: rawSky(d), transparent: d.state.transparent, order: d.order, ordinal, depthWrite: d.state.depthWrite });
      if (rawSky(d)) sky++;
    }
  });
  const ray = new Raycaster(), forward = camera.getWorldDirection(new Vector3()), on = new Vector3(), dir = new Vector3();
  let nearer = 0, fault = 0;
  for (let j = 0; j < 18; j++) for (let i = 0; i < 32; i++) {
    on.set(((i + 0.5) / 32) * 2 - 1, 1 - ((j + 0.5) / 18) * 2, 0.5).unproject(camera);
    dir.copy(on).sub(camera.position).normalize();
    const cos = dir.dot(forward);
    ray.set(camera.position, dir); ray.near = camera.near / cos; ray.far = camera.far / cos;
    const first = new Map<Object3D, number>();
    for (const h of ray.intersectObjects(meshes, false)) if (!first.has(h.object)) first.set(h.object, h.distance);
    const fragments = [...first.entries()].map(([o, d]) => ({ ...facts.get(o)!, d }));
    const skies = fragments.filter((f) => f.sky), world = fragments.filter((f) => !f.sky && f.depthWrite);
    if (skies.length === 0 || world.length === 0) continue;
    if (Math.min(...skies.map((f) => f.d)) < Math.min(...world.map((f) => f.d))) nearer++;
    fragments.sort((a, b) => Number(a.transparent) - Number(b.transparent) || a.order - b.order || a.ordinal - b.ordinal);
    let depth = Infinity, top = false;
    for (const f of fragments) {
      if (f.d > depth) continue;
      if (f.sky) top = true; else if (f.depthWrite) top = false;
      if (f.depthWrite) depth = f.d;
    }
    if (top) fault++;
  }
  return { sky, nearer, fault };
}

describe.skipIf(!DISC)(`Xbox Lite, SCENE-REGION-GATE on the disc${SKIP}`, () => {
  const PIT_EYE = { feet: [1280, -76.5, 1418], eye: [1280, -58.5, 1418], pitch: 30, yaw: 180 } as const;
  const ROOF_FEET = [1253.5, 246.1, 1231.57] as const;
  const loads = new Map<string, Promise<LoadedMap>>();
  const load = (stem: string): Promise<LoadedMap> => {
    let p = loads.get(stem);
    if (!p) { p = loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`); loads.set(stem, p); }
    return p;
  };

  it('MP81: the sky\'s nine draws carry its chain, and no other draw of the map carries one; M72 and MP6: none', async () => {
    const draws = prototypeDraws(await load('MP81'), NO_BODY);
    const sky = draws.filter(rawSky);
    expect(sky.length).toBe(9);
    for (const d of sky) expect(d.world?.gates).toEqual([CHAIN]);
    expect(draws.filter((d) => !rawSky(d) && d.world && 'gates' in d.world).length).toBe(0);
    for (const stem of ['M72', 'MP6']) expect(prototypeDraws(await load(stem), NO_BODY).filter((d) => d.world && 'gates' in d.world).length, stem).toBe(0);
  }, 120_000);

  it('MP81, the raw frame from the pit: with no mask the sky ends on top of the hall roof on a third of the view; with a body\'s mask no sky is drawn', async () => {
    const map = await load('MP81');
    const draws = prototypeDraws(map, NO_BODY);
    const open = rawFrame(map, draws, PIT_EYE, null);
    expect(open.sky, 'the sky\'s members drawn, no mask framed').toBe(9);
    expect(open.nearer, 'rays on which the sky stands nearer than the world').toBeGreaterThan(100);
    expect(open.fault, 'rays the raw frame resolves to the sky over world geometry, no mask framed').toBeGreaterThan(100);
    const gated = rawFrame(map, draws, PIT_EYE, PIT | 1);
    expect([gated.sky, gated.fault], 'the sky\'s members drawn and the rays resolved to it, a body in the pit').toEqual([0, 0]);
    expect(rawFrame(map, draws, PIT_EYE, ROOF | 1).sky, 'the sky\'s members drawn under the roof\'s mask').toBe(9);
  }, 120_000);

  it('MP81, the adapter over the map\'s own hull: a body in the pit frames 0x3b, on the roof 0x1f', async () => {
    const map = await load('MP81');
    const { groundGrid } = await import('../src/mover');
    const a = adapter(map, groundGrid(map.ground!));
    try {
      a.state.feet = [...PIT_EYE.feet];
      expect(a.step()).toEqual([0x3b]);
      a.state.feet = [...ROOF_FEET];
      expect(a.step()).toEqual([0x1f]);
    } finally { a.dispose(); }
  }, 120_000);
});
