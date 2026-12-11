// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4, Mesh, PerspectiveCamera } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import { DEFAULT_GRID_PARAMS } from '@s2u/scene';
import { loadMap, type LoadedMap, type LoadedMesh } from '../src/loadMap';
import { under } from '../src/mapMeta';
import type { TextureFlags } from '../src/materialSpec';
import { buildWorld, type WorldView } from '../src/world';

/**
 * LATER 1919 (MP52-WINDOWS-THROUGH-FOG; research 436 s4): an alpha-pass draw is keyed by its centroid where it stands
 * NOW. The original puts each alpha visual on the pipe's list keyed by the range from the camera to the visual's
 * centroid moved by the matrix it is drawn with -- the matrix stack's top, the drawn node's current world matrix
 * (`CPipe::CAlpha::Add`, r0001 `FUN_003371b0` D:L235314, the range `FUN_00290aa0` D:L235316, inserted by range
 * `FUN_00336f60` D:L235322; r0004 `FUN_00354750` D4:L256488, the range `FUN_00291e30` D4:L256490, `FUN_00354500`
 * D4:L256496). The port keyed a draw by its centroid at build and `moveNode` never re-keyed it, so MP52's rain and dust
 * sheets, held at the camera (LATER 951), kept their rest key and could sort behind windows they stand in front of -- the suspected
 * mechanism of the owner's MP52 view, NOT reproduced in a rendered run (LATER 1924). Reading, pending review. No browser: the order is the alpha pass's `renderOrder` that
 * `frame` numbers (`orderAlphaPass`).
 */

const flags = (transparent: boolean): TextureFlags => ({ bilinear: true, transparent, graded: transparent, opaque: !transparent, gs: null });
const tri = (x: number, y: number, z: number): Float32Array => new Float32Array([x, y, z, x + 1, y, z, x, y + 1, z]);
const part = (textureName: string, order: number, extra: Partial<LoadedMesh> = {}): LoadedMesh => ({
  positions: tri(0, 0, 0), uvs: new Float32Array(6), colors: new Float32Array(12).fill(1), normals: null, faceNormals: null,
  indices: new Uint32Array([0, 1, 2]), textureName, fog: true, lit: false, order, orderEnd: order, cull: true,
  alternate: false, scroll: null, ...extra,
});
/** Column-major 4x4 with translation `t` (`WorldView.moveNode`'s delta, a prop's matrix). */
const at = (t: [number, number, number]): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1];
const rgba = (alpha: number) => ({ data: new Uint8ClampedArray(16).fill(alpha), width: 2, height: 2 });

/**
 * A window 100 north of the camera (north = -z, `tacMap.ts`), a glow never moved to its east, and two sheets placed
 * 1000 south: a lone prop placement (MP52's shape: `mp52_dustfollow`'s sheets) and a world chunk under a translated path.
 */
const map = (): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', lines: null, grid: DEFAULT_GRID_PARAMS, slots: [],
  world: [
    part('window.tif', 0, { alphaPass: true, positions: tri(0, 2, -100), centre: [0, 2, -100] }),
    part('glow.tif', 256, { alphaPass: true, positions: tri(60, 2, -60), centre: [60, 2, -60] }),
    part('mist.tif', 512, { alphaPass: true, positions: tri(0, 2, 990), centre: [0, 2, 990], movePath: 'worldmodel/skyfollow' }),
  ],
  props: [{
    modelName: 'dustfollow', parts: [part('dusty.tif', 768, { alphaPass: true, positions: tri(0, 2, -10), centre: [0, 2, -10] })],
    matrices: new Float32Array(at([0, 0, 1000])), order: 768, alternate: false, facade: 0, lod: null,
    paths: ['worldmodel/dustfollow=dustfollow/near_rain_follow/g26'],
  }],
  meta: { motion: { scrolled: [], translated: ['worldmodel/skyfollow', 'worldmodel/dustfollow'], frames: new Map() } },
  textures: { 'window.tif': rgba(100), 'glow.tif': rgba(128), 'mist.tif': rgba(40), 'dusty.tif': rgba(40) },
  textureFlags: { 'window.tif': flags(true), 'glow.tif': flags(true), 'mist.tif': flags(true), 'dusty.tif': flags(true) },
  detail: {}, metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0],
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
} as unknown as LoadedMap);

function look(view: WorldView, eye: readonly number[], target: readonly number[]): void {
  const camera = new PerspectiveCamera(50, 4 / 3, 1, 20000);
  camera.position.set(eye[0]!, eye[1]!, eye[2]!);
  camera.lookAt(target[0]!, target[1]!, target[2]!);
  camera.updateMatrixWorld();
  view.frame(camera, 0);
}
const meshesOf = (view: WorldView): Mesh[] => {
  const out: Mesh[] = [];
  view.group.traverse((o) => { if (o instanceof Mesh) out.push(o); });
  return out;
};
const worldPart = (m: Mesh): LoadedMesh | undefined => m.userData.worldPart as LoadedMesh | undefined;

describe('LATER 1919: a moved alpha draw is keyed where it stands now (synthetic)', () => {
  const setUp = () => {
    const view = buildWorld(map());
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const all = meshesOf(view);
    const by = (name: string) => all.find((m) => m.name === name || worldPart(m)?.textureName === name)!;
    return { view, window: by('window.tif'), glow: by('glow.tif'), mist: by('mist.tif'), dusty: by('dustfollow') };
  };

  it('at rest the sheets, 1000 south, sort farther than the window: drawn before it', () => {
    const { view, window, glow, mist, dusty } = setUp();
    look(view, [0, 2, 0], [0, 2, -100]);
    expect(dusty.renderOrder).toBeLessThan(window.renderOrder);
    expect(mist.renderOrder).toBeLessThan(window.renderOrder);
    expect(glow.renderOrder).toBeGreaterThan(window.renderOrder);   // ~85 away against the window's 100
    view.dispose();
  });

  it('moved to the camera by moveNode, a sheet standing in front of the window sorts nearer: drawn after it', () => {
    const { view, window, mist, dusty } = setUp();
    expect(view.moveNode('worldmodel/dustfollow', at([0, 0, -1000]))).toBe(1);
    expect(view.moveNode('worldmodel/skyfollow', at([0, 0, -1000]))).toBe(1);
    look(view, [0, 2, 0], [0, 2, -100]);
    expect(dusty.renderOrder).toBeGreaterThan(window.renderOrder);   // 10 away, the window 100
    expect(mist.renderOrder).toBeGreaterThan(window.renderOrder);
    // Moved back to rest: the rest key again (the rest centroid through the move from rest, never accumulated).
    view.moveNode('worldmodel/dustfollow', at([0, 0, 0]));
    look(view, [0, 2, 0], [0, 2, -100]);
    expect(dusty.renderOrder).toBeLessThan(window.renderOrder);
    view.dispose();
  });

  it('a draw never moved keeps its order: the window and the glow rank as before the move', () => {
    const { view, window, glow } = setUp();
    look(view, [0, 2, 0], [0, 2, -100]);
    expect(glow.renderOrder).toBeGreaterThan(window.renderOrder);
    view.moveNode('worldmodel/dustfollow', at([0, 0, -1000]));
    look(view, [0, 2, 0], [0, 2, -100]);
    expect(glow.renderOrder).toBeGreaterThan(window.renderOrder);
    view.dispose();
  });

  it('a ROTATED move (half a turn about Y and an offset) re-keys the sheet at its turned centroid, not its rest one shifted', () => {
    // The review's F4: a door, a crane or a turret moves by a turn as well as an offset, through the same `set`. A sheet whose
    // centroid sits 500 off its node's origin (model (0, 2, -500)), the node at (0, 0, 1000): at rest 500 south of the camera.
    const m = map();
    m.props.push({
      modelName: 'spinfollow', parts: [part('spun.tif', 900, { alphaPass: true, positions: tri(0, 2, -500), centre: [0, 2, -500] })],
      matrices: new Float32Array(at([0, 0, 1000])), order: 900, alternate: false, facade: 0, lod: null,
      paths: ['worldmodel/spinfollow=spinfollow/g1'],
    } as LoadedMap['props'][number]);
    m.meta!.motion!.translated!.push('worldmodel/spinfollow');
    Object.assign(m.textures, { 'spun.tif': rgba(40) });
    Object.assign(m.textureFlags, { 'spun.tif': flags(true) });
    const view = buildWorld(m);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const all = meshesOf(view);
    const window = all.find((x) => worldPart(x)?.textureName === 'window.tif')!;
    const spun = all.find((x) => x.name === 'spinfollow')!;
    look(view, [0, 2, 0], [0, 2, -100]);
    expect(spun.renderOrder).toBeLessThan(window.renderOrder);      // rest key (0, 2, 500): 500 away, the window 100
    // The node stood at (0, 0, -510) turned half round about Y: the world matrix T(0, 0, -510) R_y(pi), the delta that
    // matrix times the inverse of the rest one. The centroid turns to (0, 2, 500) about the origin, then -510: (0, 2, -10),
    // 10 in front of the camera. Keyed by the translation alone it would stand at (0, 2, -1010), behind the window.
    const stand = new Matrix4().makeTranslation(0, 0, -510).multiply(new Matrix4().makeRotationY(Math.PI));
    const delta = stand.clone().multiply(new Matrix4().fromArray(at([0, 0, 1000])).invert());
    expect(view.moveNode('worldmodel/spinfollow', delta.toArray())).toBe(1);
    look(view, [0, 2, 0], [0, 2, -100]);
    expect(spun.renderOrder).toBeGreaterThan(window.renderOrder);
    view.dispose();
  });
});

const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = [process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '', PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '']
  .find((d) => d !== '' && existsSync(join(d, 'RUN/MP52.ZDB')) && existsSync(join(d, 'RUN/MP2.ZDB'))) ?? '';
const SKIP = DISC ? '' : ' -- SKIPPED: SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP52 and MP2 absent (no fixtures)';

type V3 = [number, number, number];
const range = (a: readonly number[], b: readonly number[]): number => (a[0]! - b[0]!) ** 2 + (a[1]! - b[1]!) ** 2 + (a[2]! - b[2]!) ** 2;
/** The never-moved world draws of the pass ranked by `frame`, against far to near by their rest centroid (walk order on a tie). */
function unmovedWorldRanks(meshes: Mesh[], eye: V3): { got: Mesh[]; want: Mesh[] } {
  const world = meshes.filter((m) => {
    const p = worldPart(m);
    return p?.alphaPass === true && !!p.centre && !p.movePath && m.renderOrder >= 1 && m.renderOrder < 2;
  });
  const got = [...world].sort((a, b) => a.renderOrder - b.renderOrder);
  const want = [...world].sort((a, b) => range(worldPart(b)!.centre!, eye) - range(worldPart(a)!.centre!, eye) || worldPart(a)!.order - worldPart(b)!.order);
  return { got, want };
}

describe.skipIf(!DISC)(`LATER 1919 on the dev disc${SKIP}`, () => {
  it('MP52: mp52_dustfollow moved to a camera south of a north window, its north sheet sorts nearer than the window', async () => {
    const map52 = await loadMap(new FsAssetSource(DISC), 'RUN/MP52.ZDB');
    expect(map52.meta?.motion?.translated).toContain('worldmodel/mp52_dustfollow');
    const rest = map52.meta?.worlds?.get('worldmodel/mp52_dustfollow');
    expect(rest, "the node's rest world matrix").toBeTruthy();
    const restAt: V3 = [rest![12]!, rest![13]!, rest![14]!];
    const view = buildWorld(map52);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const meshes = meshesOf(view);
    // A north window (`mp52_window_under01.tif`, the world part at centroid ~(2608, 106, 1356)); the camera 350 south of it.
    const window = meshes.find((m) => {
      const p = worldPart(m);
      return p?.textureName === 'mp52_window_under01.tif' && !!p.centre && Math.abs(p.centre[0] - 2608) < 1 && Math.abs(p.centre[2] - 1356) < 1;
    })!;
    expect(window, 'the window').toBeTruthy();
    const w = worldPart(window)!.centre!;
    const eye: V3 = [w[0], w[1], w[2] + 350];
    // `near_rain_follow/g26`: the near ring's north sheet, centroid ~(0, 13, -287) in the node's frame.
    const sheet = meshes.find((m) => m.userData.nodePath === 'worldmodel/mp52_dustfollow=mp52_dustfollow/near_rain_follow/g26')!;
    expect(sheet, 'the sheet g26').toBeTruthy();
    const sheets = meshes.filter((m) => typeof m.userData.nodePath === 'string' && (m.userData.nodePath as string).startsWith('worldmodel/mp52_dustfollow'));
    expect(sheets.length).toBe(14);
    look(view, eye, w);
    // The fault as filed: at its rest key the sheet sorts behind the window from here.
    expect(sheet.renderOrder).toBeLessThan(window.renderOrder);
    // The scene program stands the node at the camera (OBJECT_TRANSLATE_STATE, LATER 951): the move is camera - rest.
    expect(view.moveNode('worldmodel/mp52_dustfollow', at([eye[0] - restAt[0], eye[1] - restAt[1], eye[2] - restAt[2]]))).toBe(14);
    look(view, eye, w);
    expect(sheet.renderOrder).toBeGreaterThan(window.renderOrder);
    // The never-moved world draws keep their rest keys' order.
    const { got, want } = unmovedWorldRanks(meshes, eye);
    expect(got.length).toBeGreaterThan(0);
    expect(got).toEqual(want);
    view.dispose();
  }, 120_000);

  it("MP2 (no node held at the camera): the alpha pass's world draws far to near by each one's rest centroid", async () => {
    const map2 = await loadMap(new FsAssetSource(DISC), 'RUN/MP2.ZDB');
    const view = buildWorld(map2);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const meshes = meshesOf(view);
    const eye: V3 = [map2.origin[0], map2.origin[1] + 20, map2.origin[2]];
    look(view, eye, [eye[0], eye[1], eye[2] - 100]);
    const { got, want } = unmovedWorldRanks(meshes, eye);
    expect(got.length).toBeGreaterThan(0);
    expect(got).toEqual(want);
    view.dispose();
  }, 120_000);
});

/**
 * The review's F2: `movableMesh` re-keys a LONE draw only. An alpha-pass part placed more than once is one instanced draw,
 * keyed once at build (`ALPHA_INSTANCED_KEY_ADAPTATION`, research 330), and a move under a held node would leave its key
 * where it was built. So on every map on the disc (RUN/*.ZDB, `^MP?\d+`), no placement under a `MapMeta.motion.translated`
 * path is an instanced alpha-pass draw; each map's lone held alpha draws are counted. Read at rest (no `frame`): an
 * alpha-pass draw's `renderOrder` is `ALPHA_PASS_REST_ORDER` (1), a walk draw's its order times 2^-24.
 */
const RUN = DISC ? join(DISC, 'RUN') : '';
const ARCHIVES = RUN ? readdirSync(RUN).filter((f) => /^MP?\d+\.ZDB$/i.test(f)).sort() : [];

describe.skipIf(!DISC)(`LATER 1919 review F2: every map's held alpha draws are lone, none instanced${SKIP}`, () => {
  it('no instanced alpha-pass draw holds a placement under a translated path, on any map', async () => {
    const instanced: string[] = [], counts: string[] = [];
    let instancedAlpha = 0;                                       // every instanced alpha draw seen: the filter is not empty
    for (const file of ARCHIVES) {
      const loaded = await loadMap(new FsAssetSource(DISC), `RUN/${file}`);
      const held = loaded.meta?.motion?.translated ?? [];
      const follows = (p: unknown): boolean => typeof p === 'string' && held.some((t) => under(p, t));
      const view = buildWorld(loaded);
      for (const task of [...view.revealWorld, ...view.revealProps]) task();
      let lone = 0;
      for (const mesh of meshesOf(view)) {
        if (mesh.renderOrder !== 1) continue;                     // the alpha pass at rest (`ALPHA_PASS_REST_ORDER`)
        if (mesh instanceof InstancedMesh) {
          instancedAlpha++;
          const paths = (mesh.userData.nodePaths ?? []) as string[];
          for (const p of paths) if (follows(p)) instanced.push(`${file}: ${mesh.name} at ${p}`);
        } else if (follows(mesh.userData.nodePath)) lone++;
      }
      if (lone > 0) counts.push(`${file} ${lone}`);
      view.dispose();
    }
    console.log(`LATER 1919 F2: maps ${ARCHIVES.length}; lone held alpha draws: ${counts.join(', ') || 'none'}; instanced alpha draws ${instancedAlpha}, held: ${instanced.length}`);
    expect(ARCHIVES.length, 'map archives found').toBeGreaterThan(1);
    expect(instancedAlpha, 'instanced alpha-pass draws seen at all').toBeGreaterThan(0);
    expect(counts.some((c) => c.startsWith('MP52.ZDB ')), 'MP52 has its held sheets').toBe(true);
    expect(instanced, 'an instanced alpha draw under a held node').toEqual([]);
  }, 1_200_000);
});
