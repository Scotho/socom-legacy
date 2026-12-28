import { afterEach, describe, expect, it } from 'vitest';
import { Box3, BufferAttribute, BufferGeometry, DoubleSide, InstancedMesh, Layers, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Vector3, type Material, type Object3D } from 'three';
import type { MeshBasicNodeMaterial, Node } from 'three/webgpu';
import { DEFAULT_GRID_PARAMS, type GlobalLighting, type LodBand } from '@s2u/scene';
import { buildWorld, type WorldView } from '../src/world';
import { DEFAULT_LIGHTING } from '../src/lighting';
import { setModelVisualSource } from '../src/modelPackHook';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER, setWorldMerge, WORLD_MERGE_SWITCH, worldMergeOn } from '../src/worldMerge';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';

/**
 * XBOX-PERF piece 5, task 2 (product track: a CPU-side browser adaptation; nothing the game computes changes): in
 * `buildWorld`, a single-placement prop's CONSECUTIVE packets of one key (`./worldMerge` `propRunKey`, `propRuns`) are
 * merged as source data (`mergePropRun`) and drawn as ONE mesh at the first packet's place, through the same branch,
 * matrix, material, path, switch key and mover the packets had -- on by default behind a development build's switch
 * (`WORLD_MERGE_SWITCH`). Each case builds one synthetic map twice, the arm on and off, and holds what the arm must
 * leave as it was beside what it changes. A merged mesh says how many packets it draws (`userData.propPieces`).
 */

const TEX = { data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 };
const FLAGS = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
/** A ramped texture's flags: blended (`source`, `materialSpec`'s `discSpec`), transparent in three's order. */
const RAMP_FLAGS = { bilinear: true, transparent: true, graded: true, opaque: false, gs: null };
/** A texture that binds a detail pass (`LoadedMap.detail`), its gate range 450 squared. */
const DETAIL = { 'bound.tif': { name: 'grain.tif', uv: 4, range: 202500, bmode: 'ADDITIVE' } };
/** One environment material, palette index 0 (a visual names it as `reflect` 1). */
const ENV = [{ index: 0, rgba: [128, 128, 128, 128], uvScale: 1, rimOffset: 0, rimSlope: 0, texture: 'chrome.tif' }];
const UP = (): Float32Array => Float32Array.of(0, 1, 0, 0, 1, 0, 0, 1, 0);
const SIDE = (): Float32Array => Float32Array.of(1, 0, 0, 1, 0, 0, 1, 0, 0);

/** One triangle at place `order` in the walk, its x offset by the place, so a merge's vertex order reads back. */
const part = (order: number, over: Partial<LoadedMesh> = {}): LoadedMesh => ({
  positions: Float32Array.of(order, 0, 0, order + 1, 0, 0, order, 1, 0), uvs: new Float32Array(6),
  colors: new Float32Array(12).fill(0.5), normals: null, faceNormals: null, indices: Uint32Array.of(0, 1, 2),
  textureName: 'crate.tif', fog: true, lit: false, order, orderEnd: order, cull: true, alternate: false, scroll: null,
  ...over,
});
const at = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
type Entry = LoadedMap['props'][number];
const entry = (modelName: string, parts: LoadedMesh[], over: Partial<Entry> = {}): Entry => ({
  modelName, parts, matrices: new Float32Array(at(10, 0, 0)), order: parts[0]!.order, alternate: false, facade: 0, lod: null, ...over,
});
const mapOf = (props: Entry[]): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', world: [], lines: null, props,
  textures: { 'crate.tif': TEX, 'lid.tif': TEX, 'bound.tif': TEX, 'grain.tif': TEX, 'chrome.tif': TEX, 't_shadow.tif': TEX, 'glass.tif': TEX },
  textureFlags: { 'crate.tif': FLAGS, 'lid.tif': FLAGS, 'bound.tif': FLAGS, 'grain.tif': FLAGS, 'chrome.tif': FLAGS, 't_shadow.tif': FLAGS, 'glass.tif': RAMP_FLAGS },
  metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0], detail: DETAIL, envMaterials: ENV, grid: DEFAULT_GRID_PARAMS,
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  slots: [], diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
} as unknown as LoadedMap);

/** The map built with the arm `on` (or off), its props revealed; the switch put back on after. */
const build = (map: LoadedMap, on: boolean, options: Parameters<typeof buildWorld>[1] = {}): WorldView => {
  setWorldMerge(on);
  try {
    const view = buildWorld(map, options);
    for (const task of view.revealProps) task();
    return view;
  } finally { setWorldMerge(true); }
};
/** The plain meshes (not instanced) whose name is `name`, in reveal order. */
const named = (view: WorldView, name: string): Mesh[] =>
  view.group.children.filter((c): c is Mesh => c instanceof Mesh && !(c instanceof InstancedMesh) && c.name === name);
const piecesOf = (o: Object3D): number | undefined => o.userData['propPieces'] as number | undefined;
/** A mesh's drawn colours, rgba a vertex, read through the attribute (interleaved or not). */
const coloursOf = (m: Mesh): number[] => {
  const c = m.geometry.getAttribute('color');
  return Array.from({ length: c.count }, (_, i) => [c.getX(i), c.getY(i), c.getZ(i), c.getW(i)]).flat();
};

afterEach(() => { setWorldMerge(true); setModelVisualSource(null); });

describe('XBOX-PERF piece 5 task 2: single-placement runs in buildWorld', () => {
  it('the switch: on by default, its key in the page inventory', () => {
    expect(WORLD_MERGE_SWITCH).toBe('s2u.cfb.worldmerge');
    expect(worldMergeOn()).toBe(true);
    expect(PAGE_SETTING_KEYS).toContain(WORLD_MERGE_SWITCH);
    setWorldMerge(false);
    expect(worldMergeOn()).toBe(false);
    setWorldMerge(true);
    expect(worldMergeOn()).toBe(true);
  });

  it("on: a single-placement prop's consecutive packets of one key are one mesh at the first packet's place; off: one mesh a packet", () => {
    const map = mapOf([entry('crate', [part(512), part(513), part(514, { textureName: 'lid.tif' })])]);
    const off = named(build(map, false), 'crate');
    const on = named(build(map, true), 'crate');
    expect(off).toHaveLength(3);
    expect(off.map(piecesOf)).toEqual([undefined, undefined, undefined]);
    expect(on).toHaveLength(2);
    expect(on.map(piecesOf)).toEqual([2, undefined]);
    // The run's place is its first packet's; the packet after it keeps its own.
    expect(on[0]!.renderOrder).toBe(off[0]!.renderOrder);
    expect(on[1]!.renderOrder).toBe(off[2]!.renderOrder);
    // The same triangles in the same order: the second packet's vertices follow the first's, its indices rebased.
    const g = on[0]!.geometry;
    expect(g.getAttribute('position').count).toBe(6);
    expect([0, 3].map((i) => g.getAttribute('position').getX(i))).toEqual([512, 513]);
    expect(Array.from(g.getIndex()!.array)).toEqual([0, 1, 2, 3, 4, 5]);
    // The same material and matrix as the packets it stands for.
    expect((on[0]!.material as Material).name).toBe((off[0]!.material as Material).name);
    expect(on[0]!.matrix.toArray()).toEqual(off[0]!.matrix.toArray());

    // Two placements (instanced: task 4's), and packets that share a place (a tie): one draw a packet, on or off.
    const more = mapOf([
      entry('crates', [part(512), part(513)], { matrices: new Float32Array([...at(0, 0, 0), ...at(50, 0, 0)]) }),
      entry('tied', [part(0), part(0)]),
    ]);
    const view = build(more, true);
    expect(view.group.children.filter((c) => c instanceof InstancedMesh && c.name === 'crates')).toHaveLength(2);
    expect(named(view, 'tied')).toHaveLength(2);
    expect(view.group.children.some((c) => piecesOf(c) !== undefined)).toBe(false);
  });

  it("the run keeps its placement's path, switch key and mover: switching, cutting, moving and fading reach it", () => {
    const PATH = 'worldmodel/door_a';
    const map = mapOf([entry('door', [part(512), part(513)], { paths: [PATH] })]);
    const offView = build(map, false);
    const view = build(map, true);
    const [door] = named(view, 'door');
    expect(named(view, 'door')).toHaveLength(1);
    expect(piecesOf(door!)).toBe(2);
    expect(door!.userData['nodePath']).toBe(PATH);                     // the marks' clip and the turret hook read it
    expect(door!.userData['forgeBaseProp']).toEqual({ prop: 0, index: 0 });
    const rest = door!.material;

    // setNodeActive counts switch keys: one placement, one key, on or off.
    expect(offView.setNodeActive(PATH, false)).toBe(1);
    expect(view.setNodeActive(PATH, false)).toBe(1);
    expect(door!.visible).toBe(false);
    expect(view.setNodeActive(PATH, true)).toBe(1);
    expect(door!.visible).toBe(true);
    // setNodeCut, moveNode and setNodeOpacity count objects: two packets off, one run on.
    expect(offView.setNodeCut(PATH, true)).toBe(2);
    expect(view.setNodeCut(PATH, true)).toBe(1);
    expect(door!.visible).toBe(false);
    expect(view.setNodeCut(PATH, false)).toBe(1);
    expect(door!.visible).toBe(true);
    expect(view.setPlacementActive('0:0', false)).toBe(1);
    expect(door!.visible).toBe(false);
    expect(view.setPlacementActive('0:0', true)).toBe(1);
    expect(door!.visible).toBe(true);
    const shift = new Matrix4().makeTranslation(0, 0, 5).toArray();
    expect(offView.moveNode(PATH, shift)).toBe(2);
    expect(view.moveNode(PATH, shift)).toBe(1);
    expect(door!.position.toArray()).toEqual([10, 0, 5]);
    expect(named(offView, 'door').map((m) => m.position.toArray())).toEqual([[10, 0, 5], [10, 0, 5]]);
    expect(offView.setNodeOpacity(PATH, 0.5)).toBe(2);
    expect(view.setNodeOpacity(PATH, 0.5)).toBe(1);
    expect(door!.material).not.toBe(rest);                             // its material's fading twin
    expect((door!.material as Material).name).toBe((named(offView, 'door')[0]!.material as Material).name);
    expect(view.setNodeOpacity(PATH, 1)).toBe(1);
    expect(door!.material).toBe(rest);
  });

  it('a detail-bound or reflective run is not merged: each packet keeps its own draw and pass; a bound texture whose visuals lack bit 14 merges', () => {
    // Refused, not merged: each pass sits right after its own base (`detailRenderOrder`), so packet by packet the order is
    // base, pass, base, pass; one run's base then one pass over all would let a later base no longer cover an earlier
    // packet's pass where the two meet at one depth. A handful of draws a map (the census: 6 detail and 8 env passes).
    const map = mapOf([
      entry('pad', [part(512, { textureName: 'bound.tif' }), part(513, { textureName: 'bound.tif' })]),
      entry('shiny', [part(600, { reflect: 1, normals: UP() }), part(601, { reflect: 1, normals: UP() })]),
      entry('plain', [part(700, { textureName: 'bound.tif', detailOn: false }), part(701, { textureName: 'bound.tif', detailOn: false })]),
    ]);
    const off = build(map, false), on = build(map, true);
    const passes = (m: Mesh, kind: string): number => m.children.filter((c) => c.name.endsWith(` (${kind})`)).length;
    expect(named(on, 'pad')).toHaveLength(2);
    expect(named(on, 'pad').map((m) => passes(m, 'detail'))).toEqual([1, 1]);
    expect(named(on, 'shiny')).toHaveLength(2);
    expect(named(on, 'shiny').map((m) => passes(m, 'env'))).toEqual([1, 1]);
    expect(on.detailDraws).toBe(off.detailDraws);
    expect(on.detailDraws).toBe(2);
    expect(named(on, 'plain').map(piecesOf)).toEqual([2]);              // no pass to order: one draw
    // No pass hangs under it; a run's members (one mesh a packet, for the readers by `visible`) are its children.
    expect(named(on, 'plain').map((m) => m.children.filter((c) => c.userData[PROP_RUN_MEMBER] !== true).length)).toEqual([0]);
  });

  it('a banded single placement is one (lod) mesh, faded by the shared material\'s twin', () => {
    // A near ramp (100-120): the lone band at its spot is the last there (`lodIsLast`, H92), so its far edge holds.
    const BAND: LodBand = { nearFade: [100, 120], farFade: [420, 440] };
    const map = mapOf([entry('rail', [part(512), part(513)], { lod: BAND, matrices: new Float32Array(at(0, 0, 0)) })]);
    const off = build(map, false), on = build(map, true);
    const offs = named(off, 'rail (lod)'), [rail] = named(on, 'rail (lod)');
    expect(offs).toHaveLength(2);
    expect(named(on, 'rail (lod)')).toHaveLength(1);
    expect(piecesOf(rail!)).toBe(2);
    expect(on.warmExtras()).toHaveLength(off.warmExtras().length);   // one twin per shared material, as before
    const rest = rail!.material;
    const camera = new PerspectiveCamera();
    const from = (units: number): void => {
      camera.position.set(0, 0, units);
      camera.updateMatrixWorld();
      off.frame(camera, 0);
      on.frame(camera, 0);
    };
    from(90);
    expect(rail!.visible).toBe(false);
    expect(offs.map((m) => m.visible)).toEqual([false, false]);
    from(110);
    expect(rail!.visible).toBe(true);
    expect(rail!.material).not.toBe(rest);
    expect((rail!.material as Material).name).toBe('lod fade');
    expect(offs.map((m) => m.visible)).toEqual([true, true]);
    expect(offs.map((m) => (m.material as Material).name)).toEqual(['lod fade', 'lod fade']);
    from(130);
    expect(rail!.visible).toBe(true);
    expect(rail!.material).toBe(rest);
    expect(offs.map((m) => m.material === offs[0]!.material && (m.material as Material).name !== 'lod fade')).toEqual([true, true]);
  });

  it('a double-sided entry (the cull bit clear) -- blended, in a ramped band, or faded by a program -- leaves no run and no member', () => {
    // The review of 2127787cab's F1: three 0.186 draws a transparent `DoubleSide` material as two passes of the whole object,
    // backs then fronts (`Renderer.js:3783-3791`, `WebGLRenderer.js:1364, 2165`), so two packets merged would composite in
    // another order: (a) blended by vertex alpha or by its texture in three's order (`materialSpec.ts:268-274`); (b) a
    // ramped band's fading twin (`lodFade.ts:52`, its side copied at `world.ts:1052`); (c) a node a program fades
    // (`setNodeOpacity`, through the same twin). A culled entry beside them still merges: the arm ran.
    const BAND: LodBand = { nearFade: [100, 120], farFade: [420, 440] };
    const PATH = 'worldmodel/rotor';
    const map = mapOf([
      entry('rotor', [part(512, { cull: false, vertexAlpha: true }), part(513, { cull: false, vertexAlpha: true })], { paths: [PATH] }),
      entry('pane', [part(600, { cull: false, textureName: 'glass.tif' }), part(601, { cull: false, textureName: 'glass.tif' })], { matrices: new Float32Array(at(30, 0, 0)) }),
      entry('bush', [part(700, { cull: false }), part(701, { cull: false })], { lod: BAND, matrices: new Float32Array(at(0, 0, 0)) }),
      entry('crate', [part(800), part(801)], { matrices: new Float32Array(at(60, 0, 0)) }),
    ]);
    const off = build(map, false), on = build(map, true);
    // The cases are the review's: in three's order (the page's default) the blended packets are transparent and double-sided.
    for (const n of ['rotor', 'pane']) {
      const m = named(off, n)[0]!.material as Material;
      expect([m.transparent, m.side], n).toEqual([true, DoubleSide]);
    }
    for (const n of ['rotor', 'pane', 'bush (lod)']) {
      expect(named(on, n), n).toHaveLength(2);
      expect(named(on, n).map(piecesOf), n).toEqual([undefined, undefined]);
    }
    // No run and no member but the culled control's.
    expect(on.group.children.filter((c) => piecesOf(c) !== undefined).map((c) => [c.name, piecesOf(c)])).toEqual([['crate', 2]]);
    const members: string[] = [];
    on.group.traverse((o) => { if (o.userData[PROP_RUN_MEMBER] === true) members.push(o.parent?.name ?? ''); });
    expect(members).toEqual(['crate', 'crate']);
    expect(on.propObjects.length).toBe(off.propObjects.length - 1);
    // (b) inside the fade window, each packet draws through its own double-sided twin, as with the arm off.
    const camera = new PerspectiveCamera();
    camera.position.set(0, 0, 110);
    camera.updateMatrixWorld();
    off.frame(camera, 0);
    on.frame(camera, 0);
    for (const v of [off, on]) {
      expect(named(v, 'bush (lod)').map((m) => { const t = m.material as Material; return [t.name, t.transparent, t.side]; }))
        .toEqual([['lod fade', true, DoubleSide], ['lod fade', true, DoubleSide]]);
    }
    // (c) a program's fade reaches the rotor's two packets, as with the arm off.
    expect(off.setNodeOpacity(PATH, 0.5)).toBe(2);
    expect(on.setNodeOpacity(PATH, 0.5)).toBe(2);
  });

  it("the run's colours are re-lit in place on a rig change, Lit off and textures off", () => {
    const RIG: GlobalLighting = { directions: [[0, 1, 0], [1, 0, 0], [0, 0, 0]], colours: [[0.6, 0.2, 0.2], [0.1, 0.5, 0.1], [0, 0, 0]], ambient: [0.2, 0.2, 0.2] };
    const map = mapOf([entry('lamp', [part(512, { lit: true, normals: UP() }), part(513, { lit: true, normals: SIDE() })])]);
    const off = build(map, false), on = build(map, true);
    const [lamp] = named(on, 'lamp');
    expect(named(on, 'lamp')).toHaveLength(1);
    const offColours = (): number[] => named(off, 'lamp').flatMap(coloursOf);
    expect(coloursOf(lamp!)).toEqual(offColours());
    const before = coloursOf(lamp!);
    for (const v of [off, on]) v.setLighting({ ...DEFAULT_LIGHTING, rig: RIG });
    expect(coloursOf(lamp!)).toEqual(offColours());
    expect(coloursOf(lamp!)).not.toEqual(before);                       // the rig reached it
    for (const v of [off, on]) v.setUnlit(true);
    expect(coloursOf(lamp!)).toEqual(offColours());
    for (const v of [off, on]) v.setTextured(false);
    expect(coloursOf(lamp!)).toEqual(offColours());
  });

  it('untextured, shadow, alternate, detail and triangle counts are unchanged', () => {
    const map = mapOf([
      entry('crate', [part(512), part(513)]),
      entry('blank', [part(600, { textureName: null }), part(601, { textureName: null })]),
      entry('shade', [part(700, { textureName: 't_shadow.tif' }), part(701, { textureName: 't_shadow.tif' })]),
      entry('rubble', [part(800), part(801)], { alternate: true }),
      entry('pad', [part(900, { textureName: 'bound.tif' }), part(901, { textureName: 'bound.tif' })]),
    ]);
    const off = build(map, false), on = build(map, true);
    const counts = (v: WorldView) => ({ untextured: v.untextured, shadow: v.shadowDraws, alternate: v.alternateDraws, detail: v.detailDraws, triangles: v.triangles });
    expect(counts(on)).toEqual(counts(off));
    expect(counts(off)).toEqual({ untextured: 2, shadow: 2, alternate: 2, detail: 2, triangles: 10 });
    // What changed: the crate's and the rubble's runs, one draw each where two stood.
    expect(off.propObjects.length - on.propObjects.length).toBe(2);
    expect(on.propObjects.reduce((n, o) => n + (piecesOf(o) ?? 1), 0)).toBe(off.propObjects.length);
  });

  it('an editing view and a model-pack swap build as before', () => {
    const map = mapOf([entry('crate', [part(512), part(513)]), entry('swapped', [part(600), part(601)], { matrices: new Float32Array(at(30, 0, 0)) })]);
    const editing = build(map, true, { editorLight: true });
    expect(named(editing, 'crate')).toHaveLength(2);
    expect(editing.group.children.some((c) => piecesOf(c) !== undefined)).toBe(false);

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), 3));
    setModelVisualSource({ has: (id) => id === 'swapped', clone: () => new Mesh(geometry, new MeshBasicMaterial()) });
    const view = build(map, true);
    const swapped = view.group.children.filter((c) => c.name === 'swapped');
    expect(swapped).toHaveLength(1);                                   // the pack's one clone, not the packets
    expect(swapped[0]!.userData['modelPackDraw']).toBe(true);
    expect(piecesOf(swapped[0]!)).toBeUndefined();
    expect(named(view, 'crate').map(piecesOf)).toEqual([2]);           // the unmapped prop beside it still merges
  });

  it("engine order on: every draw that is not a run carries the merge-off build's renderOrder, and a run carries its first packet's", () => {
    // Codex on 598fba42d0 (LATER 2525): the engine order numbers the world's draws by their place in its list
    // (`world.ts` `reorder`, `reorderAlphaPass`); a run of three packets counted as one moved every later draw down by two
    // -- across anything at a fixed `renderOrder` (the walk decals at 0.875, the effect lights' overlays at 10).
    const map = mapOf([
      entry('crate', [part(512), part(513), part(514)]),
      entry('later', [part(600, { textureName: 'lid.tif' })]),
      entry('glass', [part(700, { alphaPass: true, centre: [0, 0, 0] })]),
    ]);
    const orders = (on: boolean): Record<string, number[]> => {
      const view = build(map, on);
      const camera = new PerspectiveCamera();
      camera.position.set(0, 2, 30);
      camera.updateMatrixWorld();
      view.setEngineOrder(true);
      view.frame(camera, 0);                                            // a new cell: `reorder`
      const first: Record<string, number[]> = {};
      for (const n of ['crate', 'later', 'glass']) first[n] = named(view, n).map((m) => m.renderOrder);
      view.frame(camera, 0);                                            // the same cell: `reorderAlphaPass`
      first['glass again'] = named(view, 'glass').map((m) => m.renderOrder);
      view.setEngineOrder(false);                                       // the rest order: each draw's own place
      for (const n of ['crate', 'later', 'glass']) first[`${n} rest`] = named(view, n).map((m) => m.renderOrder);
      return first;
    };
    const off = orders(false), on = orders(true);
    expect(named(build(map, true), 'crate').map(piecesOf)).toEqual([3]);
    expect(off['crate']).toEqual([0, 1, 2]);
    expect(on['crate']).toEqual([off['crate']![0]]);                    // the run at its first packet's number
    for (const n of ['later', 'glass', 'glass again', 'later rest', 'glass rest']) expect(on[n], n).toEqual(off[n]);
    expect(on['crate rest']).toEqual([off['crate rest']![0]]);
  });

  it("a rotated single placement whose packets' boxes are apart: the built extent equals the merge-off build's", () => {
    // Codex's finding on a006c208b7: the map's extent (`WorldView.box`) sets the far plane and the fallback fog
    // (`matchMount.ts:1390-1392`). Packet A spans x 10..11, z 0..1, packet B x 0..1, z 10..11 (model space, flat at y 0):
    // their combined box, turned 45 degrees about +y, reaches x' = 22/sqrt 2 (15.6), each packet's own only 12/sqrt 2 (8.5).
    // The prop alone decides the box. Unmerged the extent is the union of each packet's own box through the placement.
    const flatA = Float32Array.of(10, 0, 0, 10, 0, 1, 11, 0, 0), flatB = Float32Array.of(0, 0, 10, 0, 0, 11, 1, 0, 10);
    const turned = new Matrix4().makeRotationY(Math.PI / 4).setPosition(500, 0, -300);
    const map = mapOf([entry('turned', [part(512, { positions: flatA }), part(513, { positions: flatB })], { matrices: Float32Array.from(turned.toArray()) })]);
    const off = build(map, false), on = build(map, true);
    expect(named(on, 'turned').map(piecesOf)).toEqual([2]);             // the arm merged them
    expect(on.box.min.toArray()).toEqual(off.box.min.toArray());
    expect(on.box.max.toArray()).toEqual(off.box.max.toArray());
    // The case discriminates: the combined box through the placement is strictly larger.
    const combined = new Box3(new Vector3(0, 0, 0), new Vector3(11, 0, 11)).applyMatrix4(new Matrix4().fromArray(Float32Array.from(turned.toArray())));
    expect(combined.max.x - combined.min.x).toBeGreaterThan(off.box.max.x - off.box.min.x + 1);
  });

  it('a prop whose first packet is at place 0 keeps that packet its own draw at renderOrder 0; its run starts at place 1 (the review of 6861b9ca87, D1)', () => {
    // M72's sky dome (6 blended packets from place 0): `restOrder` gives place 0 `renderOrder` 0, three's default for every
    // object that sets none (`three/src/core/Object3D.js:327`; the tracer, `fire.ts:136`), so a run there was placed by
    // its first packet's depth against all of them, where packets 1 to 5 each drew after them.
    const map = mapOf([entry('dome', [part(0), part(1), part(2)])]);
    const off = named(build(map, false), 'dome'), on = named(build(map, true), 'dome');
    expect(off.map((m) => m.renderOrder)).toEqual([0, 2 ** -24, 2 ** -23]);
    expect(on.map(piecesOf)).toEqual([undefined, 2]);
    expect(on.map((m) => m.renderOrder)).toEqual([off[0]!.renderOrder, off[1]!.renderOrder]);
    expect(on.filter((m) => m.renderOrder === 0).map(piecesOf)).toEqual([undefined]);
  });
});

/**
 * The review of 6861b9ca87, D2, and the main controller's R2671 ("the identity bar holds in every mode a player can
 * select, the toggle included"): under the engine order (the page's "Engine draw order" toggle, `WorldView.setEngineOrder`)
 * a run's reserved numbers `rank .. rank + n - 1` held no draw of the map, but an object outside the walk at a
 * `renderOrder` inside them (0 unset, 0.875 the walk decals, 0.9375 the particles, 10 the effect-light overlays) sorted
 * against the whole run at `rank` where it sorted against each later packet at its own number. The lane's means: NO RUN IS
 * DRAWN WHILE THE ENGINE ORDER IS ON -- each run's members, the packets exactly, are drawn in its place at their own
 * numbers, and the run again once it is off.
 */
describe('XBOX-PERF piece 5 task 2: the engine order draws the packets, never a run (the review of 6861b9ca87, D2; R2671)', () => {
  const PATH = 'worldmodel/door_b';
  /** A near ramp (100-120), its far edge held (`lodIsLast`, H92): the rail at the origin fades from a camera 110 away. */
  const BAND: LodBand = { nearFade: [100, 120], farFade: [420, 440] };
  /** An opaque run, a draw of its own, a blended single-sided run, a ramped band's run, a run a program fades, an alpha-pass draw. */
  const toy = (): LoadedMap => mapOf([
    entry('crate', [part(512), part(513), part(514)]),
    entry('later', [part(600, { textureName: 'lid.tif' })], { matrices: new Float32Array(at(20, 0, 0)) }),
    entry('blend', [part(700, { vertexAlpha: true }), part(701, { vertexAlpha: true })], { matrices: new Float32Array(at(30, 0, 0)) }),
    entry('rail', [part(800), part(801)], { lod: BAND, matrices: new Float32Array(at(0, 0, 0)) }),
    entry('door', [part(900), part(901)], { paths: [PATH], matrices: new Float32Array(at(50, 0, 0)) }),
    entry('glass', [part(1000, { alphaPass: true, centre: [0, 0, 0] })], { matrices: new Float32Array(at(70, 0, 0)) }),
  ]);
  /** A page camera's layers (three's default: layer 0 alone). */
  const PAGE = new Layers();
  /**
   * What three's renderer lists for a camera of `layers` under `root`, its frustum aside: three 0.186
   * `Renderer._projectObject` (`three/src/renderers/common/Renderer.js:3242-3246`, `:3390-3396`) and `WebGLRenderer`'s
   * `projectObject` (`WebGLRenderer.js:1860-1864`, `:1968-1974`) pass over an object not `visible` with everything under
   * it, list one whose layers meet the camera's, and walk its children whatever its own layers.
   */
  const listed = (root: Object3D, layers: Layers = PAGE): Mesh[] => {
    const out: Mesh[] = [];
    const walk = (o: Object3D): void => {
      if (!o.visible) return;
      if (o instanceof Mesh && o.layers.test(layers)) out.push(o);
      for (const c of o.children) walk(c);
    };
    walk(root);
    return out;
  };
  const flagged = (v: WorldView, flag: string): Mesh[] => {
    const out: Mesh[] = [];
    v.group.traverse((o) => { if (o instanceof Mesh && o.userData[flag] === true) out.push(o); });
    return out;
  };
  /** One draw as three issues it: its order, its draw state, its triangles' corners (the index range read), its transform. */
  const drawOf = (m: Mesh): unknown[] => {
    const s = m.material as Material;
    const p = m.geometry.getAttribute('position'), index = m.geometry.getIndex()!;
    const corners = Array.from(index.array, (k) => [p.getX(k), p.getY(k), p.getZ(k)]).flat();
    return [m.renderOrder, m.name, s.name, s.transparent, s.depthWrite, s.side, s.blending, corners, m.matrixWorld.toArray()];
  };
  const drawsOf = (meshes: readonly Mesh[]): unknown[][] =>
    meshes.map(drawOf).sort((a, b) => (a[0] as number) - (b[0] as number) || String(a[1]).localeCompare(String(b[1])));
  /** Both views from one camera 110 units down +z (the rail inside its fade), the engine order `on` first if asked. */
  const camera = new PerspectiveCamera();
  camera.position.set(0, 0, 110);
  camera.updateMatrixWorld();
  const frame = (v: WorldView, engine: boolean): void => {
    v.setEngineOrder(engine);
    v.frame(camera, 0);
    v.group.updateMatrixWorld(true);
  };
  type Updating = Node & { isUniformNode?: boolean; name: string; value: number; update(frame: { object: Object3D }): void };
  /** The opacity three hands the fading twin's graph as it draws `m` (`lodFadeOpacity`, an object-group uniform). */
  const fadeOf = (m: Mesh): number => {
    const found = new Set<Updating>(), seen = new Set<unknown>();
    const walk = (node: Node | null | undefined): void => {
      if (!node || seen.has(node)) return;
      seen.add(node);
      const n = node as Updating;
      if (n.isUniformNode && n.name === 'lodFadeOpacity') found.add(n);
      for (const child of node.getChildren()) walk(child as Node);
    };
    walk((m.material as MeshBasicNodeMaterial).colorNode);
    expect(found.size, `one fade uniform in ${m.name}'s graph`).toBe(1);
    const [u] = [...found];
    u!.update({ object: m });
    return u!.value;
  };

  it('engine order on: the merge-on build lists what the merge-off build lists, packet for packet; no run, every member', () => {
    const map = toy();
    const off = build(map, false), on = build(map, true);
    frame(off, true);
    frame(on, true);
    const runs = flagged(on, PROP_RUN_DRAW), members = flagged(on, PROP_RUN_MEMBER);
    expect(runs.map((r) => [r.name, piecesOf(r)])).toEqual([['crate', 3], ['blend', 2], ['rail (lod)', 2], ['door', 2]]);
    expect(members).toHaveLength(9);
    const drawn = listed(on.group);
    expect(drawn.filter((m) => runs.includes(m)).map((m) => m.name), 'a run any page camera lists').toEqual([]);
    expect(members.filter((m) => !drawn.includes(m)).map((m) => m.name), 'a member no page camera lists').toEqual([]);
    expect(drawn).toHaveLength(listed(off.group).length);
    expect(drawsOf(drawn)).toEqual(drawsOf(listed(off.group)));
    // The packets' numbers: the run's members at rank, rank + 1, ... as the packets were, the run itself at its first.
    expect(members.filter((m) => m.parent!.name === 'crate').map((m) => m.renderOrder)).toEqual(named(off, 'crate').map((m) => m.renderOrder));
    // A member draws with its run's material object (the shared one, the fading twin while it fades) through its own index
    // range of the run's index: the same memory, the packet's triangles.
    for (const m of members) {
      const run = m.parent as Mesh;
      expect(m.material).toBe(run.material);
      expect(m.geometry.getIndex()!.array.buffer).toBe(run.geometry.getIndex()!.array.buffer);
    }
  });

  it('engine order on, off, on: the members drawn and the runs not, then the runs and the members not, exactly as before each', () => {
    const map = toy();
    const off = build(map, false), on = build(map, true);
    const runs = flagged(on, PROP_RUN_DRAW), members = flagged(on, PROP_RUN_MEMBER);
    const state = (): unknown => ({
      listed: listed(on.group).map((m) => m.id),
      orders: [...runs, ...members].map((o) => o.renderOrder),
      masks: [...runs, ...members].map((o) => o.layers.mask),
    });
    frame(off, false);
    frame(on, false);
    const rest = state();
    expect(runs.every((r) => listed(on.group).includes(r)) && !members.some((m) => listed(on.group).includes(m))).toBe(true);
    expect(runs.map((r) => r.renderOrder)).toEqual(runs.map((r) => named(off, r.name)[0]!.renderOrder));   // `restOrder`'s
    frame(off, true);
    frame(on, true);
    const engine = state();
    expect(runs.some((r) => listed(on.group).includes(r)), 'a run listed, engine order on').toBe(false);
    expect(members.every((m) => listed(on.group).includes(m)), 'every member listed, engine order on').toBe(true);
    expect(members.map((m) => m.renderOrder)).toEqual(runs.flatMap((r) => named(off, r.name).map((p) => p.renderOrder)));
    on.setEngineOrder(false);
    expect(state(), 'engine order off again: the rest state').toEqual(rest);
    on.setEngineOrder(true);
    expect(state(), 'engine order on again').toEqual(engine);
  });

  it('engine order on: a LOD fade and a program fade reach every member with its run\'s twin and its run\'s opacity', () => {
    const map = toy();
    const off = build(map, false), on = build(map, true);
    frame(off, true);
    frame(on, true);
    const members = (name: string): Mesh[] => flagged(on, PROP_RUN_MEMBER).filter((m) => m.parent!.name === name);
    const [rail] = named(on, 'rail (lod)');
    expect((rail!.material as Material).name).toBe('lod fade');
    expect(members('rail (lod)').map((m) => m.material)).toEqual([rail!.material, rail!.material]);
    const fading = named(off, 'rail (lod)').map(fadeOf);
    expect(fading[0]).toBeGreaterThan(0);
    expect(fading[0]).toBeLessThan(1);
    expect(members('rail (lod)').map(fadeOf)).toEqual(fading);
    // A program's fade (PB-9b, `setNodeOpacity`): the run's opacity on each member, as on each packet.
    expect(off.setNodeOpacity(PATH, 0.5)).toBe(2);
    expect(on.setNodeOpacity(PATH, 0.5)).toBe(1);
    const [door] = named(on, 'door');
    expect((door!.material as Material).name).toBe('lod fade');
    expect(members('door').map((m) => m.material)).toEqual([door!.material, door!.material]);
    expect(named(off, 'door').map(fadeOf)).toEqual([0.5, 0.5]);
    expect(members('door').map(fadeOf)).toEqual([0.5, 0.5]);
  });

  it('engine order off: the runs listed, never a member, as at 6861b9ca87', () => {
    const map = toy();
    const off = build(map, false), on = build(map, true);
    frame(off, false);
    frame(on, false);
    const runs = flagged(on, PROP_RUN_DRAW), members = flagged(on, PROP_RUN_MEMBER);
    const drawn = listed(on.group);
    expect(runs.every((r) => drawn.includes(r))).toBe(true);
    expect(members.some((m) => drawn.includes(m))).toBe(false);
    expect(runs.map((r) => r.layers.mask)).toEqual(runs.map(() => 1));
    expect(members.map((m) => m.layers.mask)).toEqual(members.map(() => 0));
    expect(drawn.reduce((n, m) => n + (piecesOf(m) ?? 1), 0)).toBe(listed(off.group).length);
  });

  it('the wireframe overlay (the Display toggle) is a packet\'s, in either order, as the merge-off build draws it', () => {
    // `syncWireframeOverlays` numbers an overlay just after its source (`renderOrder + 0.001`): one overlay of a run's
    // whole geometry at its first packet's number would draw before the later packets the engine order now draws, and in
    // three's order it would hold a band of 0.001 past the run's packets' own.
    for (const engine of [false, true]) {
      const map = toy();
      const off = build(map, false), on = build(map, true);
      for (const v of [off, on]) { v.setWireframe(true); frame(v, engine); }
      const wires = (v: WorldView): Mesh[] => listed(v.group).filter((m) => m.name.endsWith(' wireframe'));
      expect(wires(on).length, `overlays, engine order ${engine}`).toBe(wires(off).length);
      expect(drawsOf(wires(on)), `overlays, engine order ${engine}`).toEqual(drawsOf(wires(off)));
    }
  });

  it('wireframe on, engine order off: the surfaces AND the overlays in the merge-off build\'s order -- a wire between two blended packets (C99, finding 1)', () => {
    // Codex on 933d70cc14 (C99, finding 1): with the engine order off a draw's `renderOrder` is its place times 2^-24
    // (`restOrder`) and an overlay's its source's plus 0.001 (`syncWireframeOverlays`), so the overlay of the draw at place
    // 0 sorts at 0.001 -- between places 16777 (0.000999987) and 16778 (0.00100005). Merge off, three's transparent list
    // draws packet 16777, that wire, packet 16778; one run of the two drew both packets before the wire, so where they
    // overlap a pixel can change. The lane's means, as under the engine order (R2671): while the wireframe is shown no run
    // is drawn, its members are, each at its packet's own number. The comparison is the whole list, surfaces and wires.
    const map = mapOf([
      ...toy().props,
      entry('cap', [part(0)], { matrices: new Float32Array(at(90, 0, 0)) }),
      entry('veil', [part(16777, { vertexAlpha: true }), part(16778, { vertexAlpha: true })], { matrices: new Float32Array(at(-16777, 0, 0)) }),
    ]);
    const off = build(map, false), on = build(map, true);
    expect(named(on, 'veil').map(piecesOf), 'the two blended packets are one run').toEqual([2]);
    for (const v of [off, on]) { v.setWireframe(true); frame(v, false); }
    // The case: in the merge-off build the cap's wire sorts between the veil's two packets, all three blended.
    const around = (v: WorldView): [string, boolean][] => listed(v.group)
      .filter((m) => m.name === 'veil' || m.name === 'cap wireframe')
      .sort((a, b) => a.renderOrder - b.renderOrder)
      .map((m) => [m.name, (m.material as Material).transparent]);
    expect(around(off)).toEqual([['veil', true], ['cap wireframe', true], ['veil', true]]);
    expect(around(on), 'the merge-on build: the wire between the packets').toEqual(around(off));
    // Every draw a page camera lists, surfaces and wires, in order: the merge-off build's.
    const all = (v: WorldView): Mesh[] => listed(v.group);
    expect(all(on).length, 'draws listed').toBe(all(off).length);
    expect(drawsOf(all(on))).toEqual(drawsOf(all(off)));
    // Off again (the wireframe hidden): the runs listed and their members not, as before.
    for (const v of [off, on]) v.setWireframe(false);
    const runs = flagged(on, PROP_RUN_DRAW), members = flagged(on, PROP_RUN_MEMBER);
    expect(runs.every((r) => listed(on.group).includes(r)), 'every run listed, the wireframe hidden').toBe(true);
    expect(members.some((m) => listed(on.group).includes(m)), 'a member listed, the wireframe hidden').toBe(false);
  });
});
