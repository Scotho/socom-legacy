import { afterEach, describe, expect, it, vi } from 'vitest';
import { BufferGeometry, Matrix4, Mesh, type BufferAttribute, type Object3D } from 'three';
import { DEFAULT_GRID_PARAMS, type ZAnimLight } from '@s2u/scene';
import { buildWorld, type WorldView } from '../src/world';
import { EffectLights } from '../src/effectLights';
import { MarkClipper, markClipGeometry, markFrame } from '../src/markClip';
import { surfaceShade } from '../src/surfaceShade';
import { drawnTurretParts } from '../src/turretHook';
import { craneScene } from '../src/craneHook';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER, setWorldMerge } from '../src/worldMerge';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';

/**
 * XBOX-PERF piece 5 task 2, the fresh review's F1 and F2 (product track: a CPU-side browser adaptation). A merged run is
 * the CAMERAS' draw and nothing else (`PROP_RUN_DRAW`); every reader that finds the world's meshes by `visible` -- the
 * effect lights' receivers, the marks' clip, the mark colour's ray -- reads one MEMBER mesh a packet
 * (`PROP_RUN_MEMBER`: the packet's own triangles and bounds over the run's shared buffers, on no camera layer), so each
 * answers exactly as it answered with one draw a packet. Each case builds one synthetic prop twice, the arm off and on.
 */

const TEX = { data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 };
const FLAGS = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };

/** Packet at place `order`: `positions` (model space) as triangles 0 1 2, 3 4 5 ..., every vertex coloured `shade`. */
const packet = (order: number, positions: number[], shade: number): LoadedMesh => {
  const n = positions.length / 3;
  return {
    positions: Float32Array.from(positions), uvs: new Float32Array(n * 2),
    colors: Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 === 3 ? 1 : shade)), normals: null, faceNormals: null,
    indices: Uint32Array.from({ length: n }, (_, i) => i),
    textureName: 'crate.tif', fog: true, lit: false, order, orderEnd: order, cull: true, alternate: false, scroll: null,
  };
};
/** One up-facing triangle (normal +y, counter-clockwise seen from above) at (x, y, z), `s` across. */
const tri = (x: number, y: number, z: number, s = 1): number[] => [x, y, z, x, y, z + s, x + s, y, z];
/** A grid of `n` x `n` up-facing triangles over x, z in [-1, 1) at height y: a dense seam when two packets share it. */
const grid = (n: number, y = 0): number[] => {
  const out: number[] = [];
  const s = 2 / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push(...tri(-1 + i * s, y, -1 + j * s, s));
  return out;
};
const mapOf = (parts: LoadedMesh[], over: Partial<LoadedMap['props'][number]> = {}): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', world: [], lines: null,
  props: [{ modelName: 'crate', parts, matrices: Float32Array.from(new Matrix4().toArray()), order: parts[0]!.order, alternate: false, facade: 0, lod: null, ...over }],
  textures: { 'crate.tif': TEX }, textureFlags: { 'crate.tif': FLAGS },
  metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0], detail: {}, grid: DEFAULT_GRID_PARAMS,
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  slots: [], diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
} as unknown as LoadedMap);
const build = (map: LoadedMap, on: boolean): WorldView => {
  setWorldMerge(on);
  try {
    const view = buildWorld(map);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    view.group.updateMatrixWorld(true);
    return view;
  } finally { setWorldMerge(true); }
};
const flagged = (root: Object3D, flag: string): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => { if (o instanceof Mesh && o.userData[flag] === true) out.push(o); });
  return out;
};
/** Drawn: itself and every parent visible. */
const shownIn = (o: Object3D): boolean => { for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false; return true; };
/** The world-space corners of a mesh's indexed triangles, each rounded, in index order. */
const corners = (m: Mesh): string[] => {
  const g = m.geometry, p = g.getAttribute('position') as BufferAttribute, index = g.getIndex()!;
  const count = Math.min(index.count, g.drawRange.count) - g.drawRange.start;
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const v = index.getX(g.drawRange.start + i);
    const w = [p.getX(v), p.getY(v), p.getZ(v)];
    const e = m.matrixWorld.elements;
    out.push([0, 1, 2].map((k) => (e[k]! * w[0]! + e[4 + k]! * w[1]! + e[8 + k]! * w[2]! + e[12 + k]!).toFixed(3)).join(','));
  }
  return out;
};
const overlaysOf = (root: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => { if (o instanceof Mesh && o.userData.effectLightPass === true) out.push(o); });
  return out.sort((a, b) => a.id - b.id);
};
const light = (): ZAnimLight => ({
  flags: 0, node: null, atContext: false, offset: [0, 0, 0], rgb: [255, 200, 120], opacity: 64, blend: 0x48,
  ranges: [[0, 0, 5], [1, 0, 5]], duration: 1,
} as unknown as ZAnimLight);

/** Two packets of one key 100 apart: A at x 0..1, B at x 100..101. */
const apart = (): LoadedMap => mapOf([packet(512, tri(0, 0, 0), 0.25), packet(513, tri(100, 0, 0), 0.75)]);
const PATH_A = 'worldmodel/door_a';
/** `apart`, its placement at a node path (switched, cut and moved by it). */
const pathed = (): LoadedMap => mapOf([packet(512, tri(0, 0, 0), 0.25), packet(513, tri(100, 0, 0), 0.75)], { paths: [PATH_A] });
/** One light whose sphere holds both packets (reach 80 from the middle). */
const lightUp = (view: WorldView): EffectLights => {
  const lights = new EffectLights();
  lights.setReceivers(() => [view.group]);
  lights.begin({ ...light(), ranges: [[0, 0, 80], [1, 0, 80]] } as unknown as ZAnimLight, [50.5, 1, 0.5], () => true);
  return lights;
};
/** Each overlay, in the order made: the packet it re-draws (its first corner's x), where it hangs, its world matrix, whether drawn. */
const overlayFacts = (view: WorldView) => overlaysOf(view.group).map((o) => ({
  x: Math.round(Number(corners(o)[0]!.split(',')[0])),
  parent: o.parent === view.group ? 'group' : o.parent?.userData[PROP_RUN_DRAW] === true ? 'run' : 'other',
  matrix: o.matrixWorld.toArray(),
  shown: shownIn(o),
}));

afterEach(() => { setWorldMerge(true); vi.restoreAllMocks(); });

describe('XBOX-PERF piece 5 task 2: a merged run is the cameras\' draw; the readers read its members', () => {
  it('a light that begins on packet A alone of a merged run never lights B, as unmerged', () => {
    const lit = (on: boolean): { receivers: number; corners: string[] } => {
      const view = build(apart(), on);
      const lights = new EffectLights();
      lights.setReceivers(() => [view.group]);
      lights.begin(light(), [0.5, 1, 0.5], () => true);
      view.group.updateMatrixWorld(true);
      const shown = overlaysOf(view.group).filter(shownIn);
      return { receivers: lights.stats().pooled / 2, corners: shown.flatMap(corners).sort() };
    };
    const off = lit(false), on = lit(true);
    expect(off.receivers).toBe(1);
    expect(off.corners.every((c) => Number(c.split(',')[0]) < 50)).toBe(true);     // A's corners alone
    expect(on).toEqual(off);
  });

  it("a merged run's overlays are a pair a member, made in member order", () => {
    const pairs = (on: boolean): number[] => {
      const view = build(apart(), on);
      const lights = new EffectLights();
      lights.setReceivers(() => [view.group]);
      lights.warmMeshes();
      // Each overlay by the packet it re-draws (its first corner's x), in the order they were made.
      return overlaysOf(view.group).map((o) => Math.round(Number(corners(o)[0]!.split(',')[0])));
    };
    expect(pairs(false)).toEqual([0, 0, 100, 100]);
    expect(pairs(true)).toEqual(pairs(false));
  });

  it('the marks\' clip gathers the same candidate triangles in the same order on a merged run as unmerged, and never the merged draw', () => {
    // A dense seam: two packets over one plane, 36 triangles each (more than the 32 a mark keeps), A dark and B light,
    // so the kept set and the centre's colour on its tie (both opaque) say which packet the walk met first.
    const map = mapOf([packet(512, grid(6), 0.25), packet(513, grid(6), 0.75)]);
    const clipOf = (on: boolean) => {
      const view = build(map, on);
      const clipper = new MarkClipper(view.group);
      const meshes = clipper.prepare().meshes;
      const target = markClipGeometry();
      const kept = clipper.clip(markFrame([0, 0, 0], [0, 1, 0], [0, -1, 0], 2), target, 0.01);
      return {
        meshes, kept, centre: Array.from(clipper.centre), centreFound: clipper.centreFound, node: clipper.lastNodePath,
        positions: Array.from(target.getAttribute('position').array as Float32Array),
        colours: Array.from(target.getAttribute('color').array as Float32Array),
        range: [target.drawRange.start, target.drawRange.count],
      };
    };
    const off = clipOf(false), on = clipOf(true);
    expect(off.kept).toBe(32);
    expect(off.colours[0]).toBeCloseTo(0.75, 6);                                   // B's: the stack walk met B first
    expect(off.centreFound).toBe(true);
    expect(on).toEqual(off);
  });

  it('the surface shade\'s ray answers the member, never the merged draw', () => {
    const map = mapOf([packet(512, tri(0, 0, 0), 0.25), packet(513, tri(0, 0.01, 0), 0.75)]);
    const shadeOf = (on: boolean) => {
      const view = build(map, on);
      const spy = vi.spyOn(Mesh.prototype, 'raycast');
      const answer = surfaceShade(view.group)([0.2, 0, 0.2], [0, 1, 0]);
      const cast = spy.mock.contexts as Mesh[];
      spy.mockRestore();
      return { answer, cast };
    };
    const off = shadeOf(false), on = shadeOf(true);
    expect(on.answer).toEqual(off.answer);
    expect(on.answer).not.toBeNull();
    expect(on.cast.some((m) => m.userData[PROP_RUN_DRAW] === true || m.userData['propPieces'] !== undefined)).toBe(false);
    expect(on.cast.filter((m) => m.userData[PROP_RUN_MEMBER] === true)).toHaveLength(2);
  });

  it('switch, cut, opacity and move reach the merged draw and every member', () => {
    const PATH = 'worldmodel/door_a';
    const view = build(mapOf([packet(512, tri(0, 0, 0), 0.5), packet(513, tri(2, 0, 0), 0.5)], { paths: [PATH] }), true);
    const [run] = flagged(view.group, PROP_RUN_DRAW);
    const members = flagged(view.group, PROP_RUN_MEMBER);
    expect(run).toBeDefined();
    expect(members).toHaveLength(2);
    const all = [run!, ...members];
    expect(all.every(shownIn)).toBe(true);
    for (const m of members) expect(m.userData['nodePath']).toBe(PATH);
    view.setNodeActive(PATH, false);
    expect(all.some(shownIn)).toBe(false);
    view.setNodeActive(PATH, true);
    view.setNodeCut(PATH, true);
    expect(all.some(shownIn)).toBe(false);
    view.setNodeCut(PATH, false);
    expect(all.every(shownIn)).toBe(true);
    const rest = run!.material;
    view.setNodeOpacity(PATH, 0.5);
    expect(run!.material).not.toBe(rest);
    for (const m of members) expect(m.material).toBe(run!.material);            // a reader sees the fading twin
    view.setNodeOpacity(PATH, 1);
    for (const m of members) expect(m.material).toBe(rest);
    view.moveNode(PATH, new Matrix4().makeTranslation(0, 0, 5).toArray());
    view.group.updateMatrixWorld(true);
    for (const m of members) expect(m.matrixWorld.toArray()).toEqual(run!.matrixWorld.toArray());
    expect(new Matrix4().copy(run!.matrixWorld).elements[14]).toBe(5);
  });

  it('no camera layer draws a member; the merged draw is on the world\'s layers', () => {
    const view = build(apart(), true);
    const runs = flagged(view.group, PROP_RUN_DRAW), members = flagged(view.group, PROP_RUN_MEMBER);
    expect(runs).toHaveLength(1);
    expect(members).toHaveLength(2);
    expect(runs[0]!.layers.mask).toBe(1);
    for (const m of members) expect(m.layers.mask).toBe(0);
    // Each member is its packet alone: its own triangles, its own bounds; the run's buffers, not copies of them.
    expect(members.map((m) => corners(m).length)).toEqual([3, 3]);
    expect(members.map((m) => m.geometry.boundingSphere!.center.x)).toEqual([0.5, 100.5]);
    for (const m of members) {
      expect(m.geometry.getAttribute('position')).toBe(runs[0]!.geometry.getAttribute('position'));
      expect(m.geometry.getAttribute('color')).toBe(runs[0]!.geometry.getAttribute('color'));
      expect(m.geometry.getIndex()!.array.buffer).toBe(runs[0]!.geometry.getIndex()!.array.buffer);
    }
    // Not counted as draws or triangles: the view's counts are the run's, as before the members.
    expect(view.propObjects).toHaveLength(1);
    expect(view.triangles).toBe(2);
  });

  // ---- the lane reader's four more (on 0a17926e6b) ----

  it("a member's overlay hangs where its packet's did: under the run's parent, with the packet's matrix", () => {
    const facts = (on: boolean) => {
      const view = build(pathed(), on);
      const lights = new EffectLights();
      lights.setReceivers(() => [view.group]);
      lights.warmMeshes();
      view.group.updateMatrixWorld(true);
      return overlayFacts(view);
    };
    const off = facts(false);
    expect(off.map((f) => f.parent)).toEqual(['group', 'group', 'group', 'group']);
    expect(facts(true)).toEqual(off);
  });

  it('a run switched off while a light lives keeps its overlays drawn, as its packets did unmerged', () => {
    const facts = (on: boolean) => {
      const view = build(pathed(), on);
      const lights = lightUp(view);
      view.setNodeActive(PATH_A, false);
      view.group.updateMatrixWorld(true);
      const out = overlayFacts(view);
      lights.clear();
      return out;
    };
    const off = facts(false);
    expect(off.filter((f) => f.shown)).toHaveLength(2);                 // one light, one pass: a pair's one overlay a packet
    expect(facts(true)).toEqual(off);
  });

  it('a run moved while a light lives leaves its overlays where its packets\' stayed', () => {
    const facts = (on: boolean) => {
      const view = build(pathed(), on);
      const lights = lightUp(view);
      view.moveNode(PATH_A, new Matrix4().makeTranslation(0, 0, 5).toArray());
      view.group.updateMatrixWorld(true);
      const out = overlayFacts(view);
      lights.clear();
      return out;
    };
    const off = facts(false);
    expect(off.filter((f) => f.shown).every((f) => f.matrix[14] === 0)).toBe(true);   // copied at the light's begin
    expect(facts(true)).toEqual(off);
  });

  it("ending the light hides every overlay of a member where it hangs, as its packet's", () => {
    // `EffectLights.end` hides an overlay (`refresh`); only the pre-warm's `warmHide` takes one off its parent.
    const facts = (on: boolean) => {
      const view = build(pathed(), on);
      const lights = lightUp(view);
      lights.clear();
      view.group.updateMatrixWorld(true);
      return overlayFacts(view);
    };
    const off = facts(false);
    expect(off.length).toBeGreaterThan(0);
    expect(off.every((f) => !f.shown && f.parent === 'group')).toBe(true);
    expect(facts(true)).toEqual(off);
  });

  it("the turret hook lists a merged world's parts as the merge-off world's, entry for entry", () => {
    const parts = (on: boolean) => drawnTurretParts(build(pathed(), on).group, [PATH_A]);
    const off = parts(false);
    expect(off).toHaveLength(2);
    expect(parts(true)).toEqual(off);
  });

  it("the crane hook reports a switched-off merged piece as the merge-off world does", () => {
    const state = { index: 0, paused: false, valve: 0, mesh: 'crane', offset: [0, 0, 0] as const, hook: PATH_A, onMesh: 'worldmodel/on', offMesh: 'worldmodel/off', swingPath: 'worldmodel/swing' };
    const scene = (on: boolean, active: boolean) => {
      const view = build(pathed(), on);
      view.setNodeActive(PATH_A, active);
      return craneScene(view.group, [state]);
    };
    for (const active of [true, false]) expect(scene(true, active), `active ${active}`).toEqual(scene(false, active));
    expect(scene(false, false)[0]!.pieces[0]!.visible).toBe(false);
  });

  it('dispose frees each geometry once', () => {
    const view = build(apart(), true);
    const geometries = [...flagged(view.group, PROP_RUN_DRAW), ...flagged(view.group, PROP_RUN_MEMBER)].map((m) => m.geometry);
    expect(geometries).toHaveLength(3);
    const spy = vi.spyOn(BufferGeometry.prototype, 'dispose');
    view.dispose();
    const freed = spy.mock.contexts as BufferGeometry[];
    for (const g of geometries) expect(freed.filter((x) => x === g)).toHaveLength(1);
  });
});
