import { afterEach, describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4, Mesh, type Object3D } from 'three';
import { DEFAULT_GRID_PARAMS } from '@s2u/scene';
import { buildWorld, type WorldView } from '../src/world';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER, setWorldMerge } from '../src/worldMerge';
import type { LoadedMap, LoadedMesh } from '../src/loadMap';

/**
 * XBOX-PERF piece 5, the lane's R1 (libraryModelJoin's L1 red on five maps with the world merge on: library parts that
 * START HIDDEN read as shown). A library part off at the start (`LoadedMap.libraryOff`) is held off by the view
 * (`./world` `libraryOwn`, `heldOff`) through the switch of every drawn placement at its path. A merged run is switched as
 * its packets were (one switch key, one path); its members (`PROP_RUN_MEMBER`, one mesh a packet, hung under it) are on no
 * camera layer and never drawn, but a walker that reads each mesh's own `visible` -- libraryModelJoin's `drawnUnder`, the
 * crane hook's list before its member skip -- met them reading `true` under a run switched off. A member is visible
 * exactly when its run is (`./runMembers`' rule for the held runs, `placeRunMember`), so every such walker reads the
 * packets' state. Synthetic: one library part of two packets of one key (a run with the merge on), beside a part drawn.
 */

const TEX = { data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 };
const FLAGS = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
const part = (order: number): LoadedMesh => ({
  positions: Float32Array.of(order, 0, 0, order + 1, 0, 0, order, 1, 0), uvs: new Float32Array(6),
  colors: new Float32Array(12).fill(0.5), normals: null, faceNormals: null, indices: Uint32Array.of(0, 1, 2),
  textureName: 'crate.tif', fog: true, lit: false, order, orderEnd: order, cull: true, alternate: false, scroll: null,
});
const at = (x: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
type Entry = LoadedMap['props'][number];
const entry = (modelName: string, parts: LoadedMesh[], path: string, x: number): Entry => ({
  modelName, parts, matrices: new Float32Array(at(x)), order: parts[0]!.order, alternate: false, facade: 0, lod: null, paths: [path],
});

const ANCESTOR = 'worldmodel/chopper1';
const HELD = `${ANCESTOR}/pavehawk=pavehawk/rot/mainrotorstill`;
const SHOWN = `${ANCESTOR}/pavehawk=pavehawk/rot/mainrotor`;
const mapOf = (): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', world: [], lines: null,
  props: [entry('still', [part(512), part(513)], HELD, 0), entry('rotor', [part(600), part(601)], SHOWN, 20)],
  libraryOff: [HELD],
  textures: { 'crate.tif': TEX }, textureFlags: { 'crate.tif': FLAGS },
  metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0], detail: {}, envMaterials: [], grid: DEFAULT_GRID_PARAMS,
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  slots: [], diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
} as unknown as LoadedMap);

const build = (on: boolean): WorldView => {
  setWorldMerge(on);
  try {
    const view = buildWorld(mapOf());
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    return view;
  } finally { setWorldMerge(true); }
};

const under = (path: string, root: string): boolean => path === root || path.startsWith(`${root}/`) || path.startsWith(`${root}=`);
/** libraryModelJoin.test.ts's `drawnUnder` as it stands: a mesh at a path under `root` counted drawn when ITS OWN `visible` is. */
function drawnUnder(group: Object3D, root: string): { drawn: number; placed: number } {
  let drawn = 0, placed = 0;
  const m = new Matrix4();
  group.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    if (o.parent instanceof Mesh && o.parent.geometry === o.geometry) return;
    if (o instanceof InstancedMesh) {
      ((o.userData.nodePaths as string[] | undefined) ?? []).forEach((p, i) => {
        if (!under(p, root)) return;
        placed++;
        o.getMatrixAt(i, m);
        if (o.visible && !(m.elements[0] === 0 && m.elements[5] === 0 && m.elements[10] === 0)) drawn++;
      });
      return;
    }
    const path = (o.userData.nodePath ?? o.userData.switchPath ?? null) as string | null;
    if (path === null || !under(path, root)) return;
    placed++;
    if (o.visible) drawn++;
  });
  return { drawn, placed };
}
/** The picture: meshes at a path under `root` on the cameras' layer whose whole chain is visible. */
function pictured(group: Object3D, root: string): number {
  let n = 0;
  group.traverseVisible((o) => {
    if (!(o instanceof Mesh) || !o.layers.isEnabled(0)) return;
    const path = (o.userData.nodePath ?? null) as string | null;
    if (path !== null && under(path, root)) n++;
  });
  return n;
}
const members = (group: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  group.traverse((o) => { if (o instanceof Mesh && o.userData[PROP_RUN_MEMBER] === true) out.push(o); });
  return out;
};

afterEach(() => { setWorldMerge(true); });

describe('XBOX-PERF piece 5, R1: a library part that starts hidden, merged, stays hidden', () => {
  it('the synthetic map has a run at the held path with the merge on, none off', () => {
    const on = build(true), off = build(false);
    expect(on.group.children.filter((c) => c.userData[PROP_RUN_DRAW] === true && c.userData.nodePath === HELD)).toHaveLength(1);
    expect(off.group.children.some((c) => c.userData[PROP_RUN_DRAW] === true)).toBe(false);
    expect(members(on.group).filter((m) => m.userData.nodePath === HELD)).toHaveLength(2);
  });

  it.each(['on', 'off-reset'] as const)('the ancestor switched %s: the held part reads hidden with the merge on, as off', (how) => {
    for (const merge of [false, true]) {
      const view = build(merge);
      const label = `merge ${merge ? 'on' : 'off'}, ${how}`;
      view.setNodeActive(HELD, false);                                   // the opening: the world's own flag, off
      expect(drawnUnder(view.group, HELD).placed, `${label}: placed`).toBeGreaterThan(0);
      expect(drawnUnder(view.group, HELD).drawn, `${label}: opening`).toBe(0);
      // The page world (`WorldState`) as `./main` wires it: an ancestor turned on -- by a switch, or by the round's reset --
      // is followed by the node's own flag for each library part still off beneath it (`sync`; LATER 1805 F1).
      view.setNodeActive(ANCESTOR, false);
      view.setNodeActive(ANCESTOR, true);
      view.setNodeActive(HELD, false);
      expect(drawnUnder(view.group, HELD).drawn, `${label}: held part after the switch`).toBe(0);
      expect(pictured(view.group, HELD), `${label}: held part pictured`).toBe(0);
      expect(drawnUnder(view.group, SHOWN).drawn, `${label}: shown part drawn`).toBeGreaterThan(0);
      expect(pictured(view.group, SHOWN), `${label}: shown part pictured`).toBe(1 + (merge ? 0 : 1));
      if (how === 'on') {
        view.setNodeActive(ANCESTOR, true); view.setNodeActive(HELD, false);   // the round's reset, as the world sends it
        expect(drawnUnder(view.group, HELD).drawn, `${label}: after the reset`).toBe(0);
      }
    }
  });

  it("every member reads its run's visibility, whatever switched it", () => {
    const view = build(true);
    const check = (when: string): void => {
      for (const m of members(view.group)) expect(m.visible, `${when}: ${String(m.userData.nodePath)}`).toBe(m.parent!.visible);
    };
    check('built');
    view.setNodeActive(HELD, false);
    check('held off');
    view.setNodeActive(ANCESTOR, false);
    check('ancestor off');
    view.setNodeActive(ANCESTOR, true);
    view.setNodeActive(HELD, false);
    check("ancestor on, the held part's own flag after");
    expect(members(view.group).filter((m) => m.userData.nodePath === HELD).every((m) => !m.visible)).toBe(true);
    expect(members(view.group).filter((m) => m.userData.nodePath === SHOWN).every((m) => m.visible)).toBe(true);
  });
});

describe("XBOX-PERF piece 5, R1: a member's own flag stays settable (an instrument hides one alone)", () => {
  it('a member set hidden reads hidden under a shown run, and shown again when set back', () => {
    const view = build(true);
    const [m] = members(view.group);
    expect(m!.parent!.visible).toBe(true);
    m!.visible = false;
    expect(m!.visible).toBe(false);
    m!.visible = true;
    expect(m!.visible).toBe(true);
  });
});

/**
 * The world merge's fourth fold (XP-WORLDMERGE-PC4: MP81's sky undrawn at the roof spawn with the engine order on). The
 * page's warm-up saves each draw's `visible`, sets it and puts it back (`../src/renderer` `compileOne`), a run's members
 * among the draws; a member written back as it read under a hidden run stayed hidden once the run was shown, and the
 * engine order, which draws the members in the run's place, drew none of its packets. A write that leaves what the flag
 * reads unchanged changes nothing. Synthetic; `worldMergeMembers.devdisc.test.ts` holds it over every map of the disc.
 */
describe('XBOX-PERF piece 5, the fourth fold: a member written back as it reads is unchanged, its run hidden or shown', () => {
  it('the save, set and restore of a warm-up under a hidden run leaves the member shown with its run', () => {
    const view = build(true);
    const shown = members(view.group).filter((m) => m.userData.nodePath === SHOWN);
    expect(shown.length).toBeGreaterThan(0);
    view.setNodeActive(SHOWN, false);                                    // the run hidden (a switch, the gate, a band)
    for (const m of shown) {
      const was = m.visible;                                             // `compileOne`: saved ...
      expect(was).toBe(false);
      m.visible = true;                                                  // ... shown for the compile ...
      m.visible = was;                                                   // ... and put back
    }
    view.setNodeActive(SHOWN, true);                                     // the run shown again
    for (const m of shown) expect(m.visible, String(m.name)).toBe(true);
    view.setEngineOrder(true);                                           // the members drawn in the run's place: on the layer
    for (const m of shown) expect([m.visible, m.layers.isEnabled(0)], String(m.name)).toEqual([true, true]);
  });

  it('a hide of the member alone lands only while it reads shown; a show always lands', () => {
    const view = build(true);
    const [m] = members(view.group).filter((c) => c.userData.nodePath === SHOWN);
    view.setNodeActive(SHOWN, false);
    m!.visible = false;                                                  // reads hidden already: nothing to change
    view.setNodeActive(SHOWN, true);
    expect(m!.visible).toBe(true);
    m!.visible = false;                                                  // under a shown run: the member alone hidden
    view.setNodeActive(SHOWN, false);
    view.setNodeActive(SHOWN, true);
    expect(m!.visible).toBe(false);                                      // kept through its run's switching
    m!.visible = true;
    expect(m!.visible).toBe(true);
  });
});
