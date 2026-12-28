import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BufferGeometry, Box3, Group, Mesh, PerspectiveCamera, Scene, type BufferAttribute, type Object3D } from 'three';
import { DEFAULT_GRID_PARAMS, type LodBand, type ZAnimLight } from '@s2u/scene';
import { buildWorld, type WorldView } from '../src/world';
import { EffectLights } from '../src/effectLights';
import { setHeldMerge } from '../src/heldMerge';
import { heldPartDrawn, setHeldBandEye } from '../src/heldBand';
import { markCasters, SHADOW_LAYER, shadowBounds } from '../src/charShadow';
import { cloneHeld, dropCopy, SCOPE_NODE, showScopeNodes } from '../src/sights';
import { clearRunMembers, isRunDraw, isRunMember, placeRunMember, RUN_DRAW, RUN_MEMBER, RUN_MEMBERS, runMembersOf, runOfMember } from '../src/runMembers';
import type { HeldWeapon, LoadedMap, LoadedMesh } from '../src/loadMap';
import { RemotePlayers, type SpawnedBodyState } from '../src/remotePlayers';
import type { LoadedBody } from '../src/body';
import { BodyFlag } from '../src/net/protocol';
import { DEFAULT_LIGHTING } from '../src/lighting';

/**
 * XBOX-PERF piece 1, the mend of the landed held-weapon arm (product track: a CPU-side browser adaptation). A held run is
 * the CAMERAS' draw and nothing else (`RUN_DRAW`). Its pieces live on as MEMBER meshes (`RUN_MEMBER`: the piece's own
 * triangles and bounds over the run's shared buffers) in a list ON THE RUN (`runMembersOf`), with NO parent: no member is in
 * the scene graph, so no walk of the scene meets one and a frame pays nothing for them. The effect lights are the members'
 * ONE reader: a visible run is replaced by its members as receivers, each placed at its run when it is read. Each case builds
 * one synthetic weapon twice, the arm off and on. No GPU: what a frame draws is the Playwright specs' (`e2e/heldLightEdge.spec.ts`,
 * `e2e/heldMergeLight.spec.ts`, UNRUN here).
 */
const TEX = { data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 };
const FLAGS = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
const NEAR: LodBand = { nearFade: [0, 0], farFade: [60, 60] };

/** One up-facing triangle at x, `s` across, every lane a function of the seed. */
const piece = (x: number, over: Partial<LoadedMesh> = {}): LoadedMesh => ({
  positions: Float32Array.of(x, 0, 0, x, 0, 1, x + 1, 0, 0), uvs: new Float32Array(6),
  colors: Float32Array.from({ length: 12 }, (_, i) => (i % 4 === 3 ? 1 : 0.5)), normals: null, faceNormals: null,
  indices: Uint32Array.of(0, 1, 2), textureName: 'a.tif', fog: true, lit: false, order: 0, orderEnd: 0, cull: true, alternate: false, scroll: null, ...over,
});
/** Three pieces of one run, 100 apart: A at x 0, B at x 100, C at x 200. */
const apart = (): LoadedMesh[] => [piece(0), piece(100), piece(200)];
const mapOf = (parts: LoadedMesh[]): LoadedMap => ({
  archive: 'SYN', camera: null, path: 'SYN.ZDB', name: 'synthetic', world: [], lines: null, props: [],
  textures: { 'a.tif': TEX }, textureFlags: { 'a.tif': FLAGS },
  metersPerUnit: 0.1, lightRig: null, origin: [0, 0, 0], detail: {}, grid: DEFAULT_GRID_PARAMS,
  collision: { positions: new Float32Array(0), colors: new Uint8Array(0), polygons: 0 },
  slots: [], diagnostics: [], loadMs: 0, timings: { fetch: 0, decode: 0, postedAt: 0 },
  weapons: { gun: { name: 'gun', parts, points: [] } satisfies HeldWeapon },
} as unknown as LoadedMap);
/** The weapon, built with the arm `on` or off, hung under a root moved to x 7 (a weapon hangs in its holder's frame). */
const build = (parts: LoadedMesh[], on: boolean): { view: WorldView; root: Group; gun: Group } => {
  setHeldMerge(on);
  try {
    const view = buildWorld(mapOf(parts));
    const gun = view.held('gun')!;
    const root = new Group();
    root.position.set(7, 0, 0);
    root.add(gun);
    root.updateMatrixWorld(true);
    return { view, root, gun };
  } finally { setHeldMerge(true); }
};
const flagged = (root: Object3D, flag: string): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => { if (o instanceof Mesh && o.userData[flag] === true) out.push(o); });
  return out;
};
/** Every member of every run under `root`, through the runs' own lists (a member is no child of anything). */
const membersIn = (root: Object3D): Mesh[] => flagged(root, RUN_DRAW).flatMap((run) => [...runMembersOf(run)]);
/** Every object a walk of `root` meets, the lights' overlays left out. */
const walked = (root: Object3D): Object3D[] => {
  const out: Object3D[] = [];
  root.traverse((o) => { if (o.userData.effectLightPass !== true) out.push(o); });
  return out;
};
const shownIn = (o: Object3D): boolean => { for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false; return true; };
/** The world-space corners of a mesh's indexed triangles, rounded, in index order. */
const corners = (m: Mesh): string[] => {
  const g = m.geometry, p = g.getAttribute('position') as BufferAttribute, index = g.getIndex()!;
  const out: string[] = [];
  for (let i = 0; i < index.count; i++) {
    const v = index.getX(i), e = m.matrixWorld.elements;
    const w = [p.getX(v), p.getY(v), p.getZ(v)];
    out.push([0, 1, 2].map((k) => (e[k]! * w[0]! + e[4 + k]! * w[1]! + e[8 + k]! * w[2]! + e[12 + k]!).toFixed(3)).join(','));
  }
  return out;
};
const overlaysOf = (root: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => { if (o instanceof Mesh && o.userData.effectLightPass === true) out.push(o); });
  return out.sort((a, b) => a.id - b.id);
};
const light = (reach = 5): ZAnimLight => ({
  flags: 0, node: null, atContext: false, offset: [0, 0, 0], rgb: [255, 200, 120], opacity: 64, blend: 0x48,
  ranges: [[0, 0, reach], [1, 0, reach]], duration: 1,
} as unknown as ZAnimLight);
const lightsOver = (root: Object3D): EffectLights => { const l = new EffectLights(); l.setReceivers(() => [root]); return l; };
/** Each overlay: the piece it re-draws (its first corner), where it hangs, its world matrix, its layer, its order, whether drawn. */
const overlayFacts = (root: Object3D, gun: Object3D) => overlaysOf(root).map((o) => ({
  at: corners(o)[0]!, parent: o.parent === gun ? 'gun' : 'other', matrix: o.matrixWorld.toArray(), layers: o.layers.mask,
  order: o.renderOrder, shown: shownIn(o),
})).sort((a, b) => a.at.localeCompare(b.at));
/** The camera's test of a mesh: layer 0 and every parent visible. */
const cameraDraws = (root: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => { if (o instanceof Mesh && o.userData.effectLightPass !== true && o.layers.isEnabled(0) && shownIn(o)) out.push(o); });
  return out;
};
const triangles = (ms: Mesh[]): number => ms.reduce((n, m) => n + m.geometry.getIndex()!.count / 3, 0);

afterEach(() => { setHeldMerge(true); vi.restoreAllMocks(); });

describe('XBOX-PERF piece 1: a held run is the cameras\' draw; the lights read its members, which are in no scene graph', () => {
  it('a light that begins on piece A alone of a held run never lights B or C, as unmerged', () => {
    const lit = (on: boolean) => {
      const { root, gun } = build(apart(), on);
      const lights = lightsOver(root);
      lights.begin(light(), [7.5, 1, 0.5], () => true);
      root.updateMatrixWorld(true);
      return { pairs: lights.stats().pooled / 2, corners: overlaysOf(gun).filter(shownIn).flatMap(corners).sort() };
    };
    const off = lit(false), on = lit(true);
    expect(off.pairs).toBe(1);
    expect(off.corners.every((c) => Number(c.split(',')[0]) < 50)).toBe(true);
    expect(on).toEqual(off);
  });

  it('a light that begins on A and walks across the run lights what the unmerged weapon lit, A alone', () => {
    const lit = (on: boolean) => {
      const { root, gun } = build(apart(), on);
      const lights = lightsOver(root);
      let at: [number, number, number] = [7.5, 1, 0.5];
      lights.begin(light(), at, () => true, () => at);
      for (const x of [57.5, 107.5, 207.5]) { at = [x, 1, 0.5]; lights.update(0.01); }
      root.updateMatrixWorld(true);
      return overlaysOf(gun).filter(shownIn).flatMap(corners).sort();
    };
    expect(lit(true)).toEqual(lit(false));
  });

  it('a weapon that moves after the light began keeps the unmerged reach', () => {
    const lit = (on: boolean) => {
      const { root, gun } = build(apart(), on);
      const lights = lightsOver(root);
      lights.begin(light(), [7.5, 1, 0.5], () => true);
      root.position.set(-93, 0, 0);                      // B now stands where the light is
      root.updateMatrixWorld(true);
      lights.update(0.01);
      return overlaysOf(gun).filter(shownIn).flatMap(corners).sort();
    };
    const off = lit(false);
    expect(off).toHaveLength(3);
    expect(lit(true)).toEqual(off);
  });

  it("a member's overlay hangs where its piece's did, with the piece's transform, layer and order", () => {
    const facts = (on: boolean) => {
      const { root, gun } = build(apart(), on);
      lightsOver(root).warmMeshes();
      root.updateMatrixWorld(true);
      return overlayFacts(root, gun);
    };
    const off = facts(false);
    expect(off).toHaveLength(6);                          // a pair a piece
    expect(off.every((f) => f.parent === 'gun' && f.layers === 1 && f.order === 10)).toBe(true);
    expect(facts(true)).toEqual(off);
  });

  it('the lights take a run\'s members as receivers, each with its own bounds, and never the run', () => {
    const { root } = build(apart(), true);
    const [run] = flagged(root, RUN_DRAW);
    expect(run).toBeDefined();
    expect(isRunDraw(run!)).toBe(true);
    const members = runMembersOf(run!);
    expect(members).toHaveLength(3);
    lightsOver(root).warmMeshes();
    expect(overlaysOf(root)).toHaveLength(6);               // a pair a member
    expect(overlaysOf(root).some((o) => o.geometry === run!.geometry)).toBe(false);
    for (const m of members) expect(overlaysOf(root).filter((o) => o.geometry === m.geometry)).toHaveLength(2);
    // a light on each piece in turn pairs that piece alone: three corners, never the run's nine
    for (const [i, x] of [7.5, 107.5, 207.5].entries()) {
      const b = build(apart(), true);
      const lights = lightsOver(b.root);
      lights.begin(light(), [x, 1, 0.5], () => true);
      b.root.updateMatrixWorld(true);
      const lit = overlaysOf(b.gun).filter(shownIn);
      expect(lights.stats().pooled).toBe(2);
      expect(lit.flatMap(corners)).toHaveLength(3);
      expect(lit[0]!.geometry).toBe(runMembersOf(flagged(b.root, RUN_DRAW)[0]!)[i]!.geometry);
    }
  });

  it('a member\'s world matrix follows its run at the moment a light reads it (the weapon moved between two lights)', () => {
    const lit = (on: boolean) => {
      const { root, gun } = build(apart(), on);
      const lights = lightsOver(root);
      lights.begin(light(), [7.5, 1, 0.5], () => true);    // on A
      const first = lights.stats().pooled / 2;
      root.position.set(-193, 0, 0);                      // C now stands where the lights are; nothing walks a member
      lights.begin(light(), [7.5, 1, 0.5], () => true);
      root.updateMatrixWorld(true);
      return { root, first, pairs: lights.stats().pooled / 2, corners: overlaysOf(gun).filter(shownIn).flatMap(corners).sort() };
    };
    const off = lit(false), on = lit(true);
    expect(off.first).toBe(1);
    expect(off.pairs).toBe(2);                            // A at the first light, C at the second; B never
    expect(off.corners).toHaveLength(6);
    expect({ first: on.first, pairs: on.pairs, corners: on.corners }).toEqual({ first: off.first, pairs: off.pairs, corners: off.corners });
    const [run] = flagged(on.root, RUN_DRAW);
    expect(run!.matrixWorld.elements[12]).toBe(-193);
    for (const m of runMembersOf(run!)) expect(m.matrixWorld.toArray()).toEqual(run!.matrixWorld.toArray());
    // the one helper: a member put where its run is now
    on.root.position.set(40, 0, 0);
    on.root.updateMatrixWorld(true);
    const [member] = runMembersOf(run!);
    expect(member!.matrixWorld.elements[12]).toBe(-193);  // stale until read: no walk reaches it
    expect(placeRunMember(member!)).toBe(member);
    expect(member!.matrixWorld.toArray()).toEqual(run!.matrixWorld.toArray());
  });

  it('no member is in the scene graph: the scene holds exactly the meshes the base build holds', () => {
    const { root, gun } = build(apart(), true);
    const runs = flagged(root, RUN_DRAW);
    expect(runs).toHaveLength(1);
    // The landed arm's weapon is one group and one mesh a run (three pieces of one key: one run): the root, the gun, the run.
    const count = (): number[] => [walked(root).length, walked(root).filter((o) => o instanceof Mesh).length];
    expect(count()).toEqual([3, 1]);
    expect(gun.children).toEqual(runs);
    expect(runs[0]!.children).toHaveLength(0);
    expect(flagged(root, RUN_MEMBER)).toHaveLength(0);    // no walk meets a member
    const members = membersIn(root);
    expect(members).toHaveLength(3);
    for (const m of members) { expect(m.parent).toBeNull(); expect(m.children).toHaveLength(0); expect(isRunMember(m)).toBe(true); expect(runOfMember(m)).toBe(runs[0]); }
    // ... and still after the lights have paired and lit them: only overlays join the graph, beside the run
    const lights = lightsOver(root);
    lights.warmMeshes(); lights.warmDone();
    lights.begin(light(500), [107.5, 1, 0.5], () => true);
    expect(count()).toEqual([3, 1]);
    for (const m of members) expect(m.parent).toBeNull();
    expect(overlaysOf(root).every((o) => o.parent === gun)).toBe(true);
  });

  it('the run is on the weapon\'s layers and holds no child; each member is its piece alone over the run\'s buffers', () => {
    const { root } = build(apart(), true);
    const runs = flagged(root, RUN_DRAW), members = membersIn(root);
    expect(runs).toHaveLength(1);
    expect(members).toHaveLength(3);
    expect(runs[0]!.layers.mask).toBe(1);
    expect(runMembersOf(runs[0]!)).toBe(runMembersOf(runs[0]!));     // one list a run, made once
    expect(Object.keys(runs[0]!.userData)).not.toContain(RUN_MEMBERS);   // three's clone copies `userData` through JSON: the list is not in it
    for (const m of members) { expect(m.layers.mask).toBe(0); expect(m.parent).toBeNull(); expect(isRunMember(m)).toBe(true); expect(isRunDraw(m)).toBe(false); }
    expect(members.map((m) => corners(m).length)).toEqual([3, 3, 3]);
    expect(members.map((m) => m.geometry.boundingSphere!.center.x)).toEqual([0.5, 100.5, 200.5]);
    for (const m of members) {
      expect(m.geometry.getAttribute('position')).toBe(runs[0]!.geometry.getAttribute('position'));
      expect(m.geometry.getAttribute('color')).toBe(runs[0]!.geometry.getAttribute('color'));
      expect(m.geometry.getIndex()!.array.buffer).toBe(runs[0]!.geometry.getIndex()!.array.buffer);
      expect(m.material).toBe(runs[0]!.material);
    }
    expect(triangles(cameraDraws(root))).toBe(3);        // the cameras draw the run's three triangles once
  });

  it('the weapon casts its shadow once, and its bounds are the unmerged weapon\'s', () => {
    const cast = (on: boolean) => {
      const { gun } = build(apart(), on);
      markCasters(gun);
      const onLayer: Mesh[] = [];
      gun.traverse((o) => { if (o instanceof Mesh && o.layers.isEnabled(SHADOW_LAYER)) onLayer.push(o); });
      const box = shadowBounds(gun, new Box3());
      return { triangles: triangles(onLayer), members: onLayer.filter(isRunMember).length, off: membersIn(gun).filter((m) => m.layers.isEnabled(SHADOW_LAYER)).length, box: [...box.min.toArray(), ...box.max.toArray()] };
    };
    const off = cast(false), on = cast(true);
    expect(on.members).toBe(0);
    expect(on.off).toBe(0);                               // `markCasters` walks the graph: it never meets a member
    expect(on.triangles).toBe(off.triangles);
    expect(on.box).toEqual(off.box);
  });

  it('a copy of a held weapon (cloneHeld, dropCopy, a plain clone) is drawn and lit as the unmerged copy was, with its own members', () => {
    const { gun } = build(apart(), true);
    const off = build(apart(), false).gun;
    const original = membersIn(gun);
    const copies = (g: Group): Object3D[] => [cloneHeld(g, null, null), dropCopy(g)!, g.clone(true)];
    const unmerged = copies(off);
    copies(gun).forEach((copy, k) => {
      // the graph: the landed arm's -- the group and its run -- and a walk of its meshes (`test/weaponLodBand.test.ts`) meets no member
      expect(walked(copy)).toHaveLength(2);
      expect(walked(copy).filter((o) => o instanceof Mesh).some(isRunMember)).toBe(false);
      const [run] = flagged(copy, RUN_DRAW);
      expect(run).toBeDefined();
      expect(run!.children).toHaveLength(0);
      expect(triangles(cameraDraws(copy))).toBe(triangles(cameraDraws(unmerged[k]!)));
      copy.traverse((o) => { o.layers.disable(0); });       // the zone gate's walk, the base's own line
      expect(triangles(cameraDraws(copy))).toBe(0);
      copy.traverse((o) => { o.layers.enable(0); });
      // its OWN members: none of the original's meshes, each over the shared piece geometry, each naming the copy's run
      const members = runMembersOf(run!);
      expect(members).toHaveLength(3);
      for (const [i, m] of members.entries()) {
        expect(original.includes(m)).toBe(false);
        expect(m.geometry).toBe(original[i]!.geometry);
        expect(m.parent).toBeNull();
        expect(runOfMember(m)).toBe(run);
        expect(m.material).toBe((run as Mesh).material);
      }
      expect(membersIn(gun)).toEqual(original);            // the original's list is untouched
      // lit as the unmerged copy: a light on A alone, the copy moved from where the original stands
      const lit = (c: Object3D) => {
        const root = new Group();
        root.position.set(7, 0, 30);
        root.add(c);
        const lights = lightsOver(root);
        lights.begin(light(), [7.5, 1, 30.5], () => true);
        root.updateMatrixWorld(true);
        return { pairs: lights.stats().pooled / 2, corners: overlaysOf(c).filter(shownIn).flatMap(corners).sort(), facts: overlayFacts(root, c) };
      };
      const want = lit(unmerged[k]!);
      expect(want.corners).toHaveLength(3);                // A alone, not the run's nine
      expect(lit(copy)).toEqual(want);
    });
  });

  it('hide, band and move reach the run and, through it, every member the lights read', () => {
    const parts = apart().map((p) => piece(p.positions[0]!, { lod: NEAR, lodAt: [0, 0, 0], lodLast: false }));
    const { root, gun } = build(parts, true);
    const off = build(parts, false);
    const [run] = flagged(root, RUN_DRAW), members = membersIn(root);
    expect(run).toBeDefined();
    expect(members).toHaveLength(3);
    // hidden with its weapon: a light over the whole weapon finds no receiver, in either build; shown again, three
    const pairsAt = (b: { root: Group }): number => { const l = lightsOver(b.root); l.begin(light(500), [107.5, 1, 0.5], () => true); return l.stats().pooled / 2; };
    gun.visible = false; off.gun.visible = false;
    expect([pairsAt({ root }), pairsAt(off)]).toEqual([0, 0]);
    gun.visible = true; off.gun.visible = true;
    expect([pairsAt({ root }), pairsAt(off)]).toEqual([3, 3]);
    for (const m of members) expect(m.visible).toBe(true);
    // the band: a member's overlay answers the band question as its piece's did, at the eye's range
    for (const [eye, drawn] of [[{ x: 7, y: 0, z: 0 }, true], [{ x: 7, y: 0, z: 500 }, false]] as const) {
      setHeldBandEye(root, eye); setHeldBandEye(off.root, eye);
      for (const w of [root, off.root]) lightsOver(w).warmMeshes();
      const answers = (r: Object3D): boolean[] => overlaysOf(r).map(heldPartDrawn);
      expect(answers(root).length).toBe(answers(off.root).length);
      expect(answers(root).every((a) => a === drawn)).toBe(true);
      expect(answers(off.root).every((a) => a === drawn)).toBe(true);
    }
    root.position.set(3, 0, 5);
    lightsOver(root).begin(light(), [3.5, 1, 5.5], () => true);   // the lights' read places them
    for (const m of members) expect(m.matrixWorld.toArray()).toEqual(run!.matrixWorld.toArray());
  });

  it('a run hidden by a kit gives no receiver; the visible piece is untouched', () => {
    /** A member is shown exactly when its run is (it has no parent and no kit walk reaches it); anything else by its own chain. */
    const memberShown = (m: Mesh): boolean => (isRunMember(m) ? shownIn(runOfMember(m)!) : shownIn(m));
    const parts = [piece(0, { node: SCOPE_NODE }), piece(100, { node: SCOPE_NODE }), piece(200)];
    const THERMAL_KIT = [101, 15, 195];                    // a sniper (101) with the thermal scope (195): `scope` is hidden
    const state = (on: boolean) => {
      const built = build(parts, on);
      showScopeNodes(built.gun, [], -1);                   // no thermal scope: the plain scope shows
      const shown = flagged(built.root, RUN_DRAW).concat(membersIn(built.root), built.gun.children.filter((c): c is Mesh => c instanceof Mesh && !isRunDraw(c))).filter((m, i, a) => a.indexOf(m) === i && m.userData.node === SCOPE_NODE);
      for (const m of shown) expect(memberShown(m)).toBe(true);
      showScopeNodes(built.gun, THERMAL_KIT, 101);
      return { ...built, shown };
    };
    const off = state(false), on = state(true);
    const scopeRun = on.shown.find(isRunDraw), scopeMembers = on.shown.filter(isRunMember);
    expect(scopeRun).toBeDefined();
    expect(scopeMembers).toHaveLength(2);
    // The hidden state itself: the scope's run, its members and the unmerged pieces are not shown, so no camera draws them.
    expect(off.shown).toHaveLength(2);
    for (const m of [...off.shown, ...on.shown]) expect(memberShown(m)).toBe(false);
    expect(scopeRun!.visible).toBe(false);                  // the run stops drawing: `showScopeNodes` sets its `visible`; its members are read through it
    for (const m of scopeMembers) expect(runOfMember(m)).toBe(scopeRun);
    expect(cameraDraws(on.root).includes(scopeRun!)).toBe(false);
    expect(cameraDraws(on.root).some((m) => scopeMembers.includes(m))).toBe(false);
    expect(triangles(cameraDraws(on.root))).toBe(1);        // the third piece alone
    expect(triangles(cameraDraws(off.root))).toBe(1);
    // A light begun while the scope is hidden: no receiver in either build, so the overlays are the visible piece's alone.
    const lit = (b: { root: Group; gun: Group }, at: [number, number, number]) => {
      const lights = lightsOver(b.root);
      lights.begin(light(), at, () => true);
      b.root.updateMatrixWorld(true);
      return { pairs: lights.stats().pooled / 2, facts: overlayFacts(b.root, b.gun), corners: overlaysOf(b.gun).filter(shownIn).flatMap(corners).sort() };
    };
    const over = lit(on, [7.5, 1, 0.5]), same = lit(off, [7.5, 1, 0.5]);
    expect(same.corners).toHaveLength(0);                   // the hidden scope under the light is no receiver
    expect(over).toEqual(same);
    const near = lit(on, [207.5, 1, 0.5]), nearOff = lit(off, [207.5, 1, 0.5]);
    expect(nearOff.corners).toHaveLength(3);                // the visible piece is lit as it was
    expect(near).toEqual(nearOff);
    showScopeNodes(on.gun, [], -1);                         // shown again by the plain kit: the run and members follow
    for (const m of on.shown) expect(memberShown(m)).toBe(true);
    showScopeNodes(off.gun, [], -1);
    const back = lit(on, [7.5, 1, 0.5]), backOff = lit(off, [7.5, 1, 0.5]);   // and the scope under the light is a receiver again
    expect(backOff.pairs).toBe(1);
    expect(backOff.corners.some((c) => c.startsWith('7.000'))).toBe(true);
    expect(back).toEqual(backOff);
  });

  it('the instrument\'s fault (`e2e/heldMergeScene.ts` `injectRunFault`): a copy\'s run with its list emptied and its flag off is one ordinary receiver', () => {
    const lit = (fault: boolean) => {
      const copy = build(apart(), true).gun.clone(true);
      if (fault) for (const run of flagged(copy, RUN_DRAW)) { clearRunMembers(run); delete run.userData[RUN_DRAW]; }
      const root = new Group();
      root.add(copy);
      const lights = lightsOver(root);
      lights.begin(light(), [0.5, 1, 0.5], () => true);
      root.updateMatrixWorld(true);
      return { pairs: lights.stats().pooled / 2, corners: overlaysOf(copy).filter(shownIn).flatMap(corners).length, members: copy.children.flatMap((c) => [...runMembersOf(c as Mesh)]).length };
    };
    expect(lit(false)).toEqual({ pairs: 1, corners: 3, members: 3 });   // the cure: A alone
    expect(lit(true)).toEqual({ pairs: 1, corners: 9, members: 0 });    // the landed arm: the whole run, by the union of its bounds
  });

  it('dispose frees each geometry once', () => {
    const { view, root } = build(apart(), true);
    const geometries = [...flagged(root, RUN_DRAW), ...membersIn(root)].map((m) => m.geometry);
    expect(new Set(geometries).size).toBe(4);
    const copy = cloneHeld(root, null, null);             // a copy's members are over the same four: nothing more to free
    expect(membersIn(copy).map((m) => m.geometry)).toEqual(geometries.slice(1));
    const spy = vi.spyOn(BufferGeometry.prototype, 'dispose');
    view.dispose();
    const freed = spy.mock.contexts as BufferGeometry[];
    for (const g of geometries) expect(freed.filter((x) => x === g)).toHaveLength(1);
  });

  it('the shadow layer, the character shadow, the remote zone gate and the dev count know no member: their files are the base\'s', () => {
    for (const file of ['shadowLayer.ts', 'charShadow.ts', 'remotePlayers.ts', 'matchMount.ts']) {
      const src = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
      for (const word of ['runMembers', RUN_MEMBER, RUN_DRAW, 'isRunMember', 'setCameraLayer']) expect(src.includes(word), `${file}: ${word}`).toBe(false);
    }
    const own = readFileSync(new URL('../src/runMembers.ts', import.meta.url), 'utf8');
    expect(own.includes('setCameraLayer')).toBe(false);   // the camera-layer helper kept a scene-graph member undrawn: gone
    // the dev count's own walk (`./matchMount`: every mesh under a body, and those on layer 0) over the weapon: the landed arm's one mesh
    const { gun } = build(apart(), true);
    let meshes = 0, onLayer0 = 0;
    gun.traverse((o) => { if ((o as { isMesh?: boolean }).isMesh) { meshes++; if (o.layers.isEnabled(0)) onLayer0++; } });
    expect([meshes, onLayer0]).toEqual([1, 1]);
  });

  it('off: no run and no member', () => {
    const { root, gun } = build(apart(), false);
    expect(flagged(root, RUN_DRAW)).toHaveLength(0);
    expect(flagged(root, RUN_MEMBER)).toHaveLength(0);
    expect(membersIn(root)).toHaveLength(0);
    for (const m of gun.children) expect(runMembersOf(m as Mesh)).toHaveLength(0);
    expect(gun.children).toHaveLength(3);
  });
});

/** The remote players' real zone gate (`RemotePlayers.applyZoneGate`) over bodies that carry a held weapon, the arm on and off. */
describe('XBOX-PERF piece 1: the remote zone gate sees no member at all', () => {
  const body = (): LoadedBody => {
    const I = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
    const part = (name: string, parent: number) => ({ name, parent, bindLocal: Float32Array.from(I), bindWorld: Float32Array.from(I), bbox: Float32Array.of(-1, -1, -1, 1, 1, 1) });
    return {
      character: 'mp6_seal1', model: 'seal_A_des', dressedBy: 'character.rdr', textureAsset: 'sealtex',
      parts: [part('skel_root', -1), part('hips', 0), part('rhand', 1), part('head', 1)],
      subMeshes: [{
        textureName: null, fog: false, positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
        uvs: new Float32Array(6), indices: Uint32Array.of(0, 1, 2), skinIndex: new Uint16Array(12), skinWeight: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
      }],
      fittings: [], missing: [], at: null, height: 19, eye: null, carries: { rifle: null, pistol: null },
      stats: { vertices: 3, triangles: 1, parts: 4, subMeshes: 1, batches: 1, maxInfluences: 1, droppedWeight: 0, fittings: 0 },
    };
  };
  const stateOf = (id: number, feet: [number, number, number]): SpawnedBodyState => ({
    id, feet, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BodyFlag.Alive, stance: 0, landing: 0, jumps: 0,
    ground: 0, groundForward: 0, groundRight: 0, groundCls: -1, stickSnaps: 0, action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
    overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0, trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0,
    peek: 0, weapon: 255, slot: 0, spawns: 1,
  });
  const IDS = [2, 3];
  /** Two bodies, the first with the weapon from its first frame; `arm` the held merge's. */
  const rig = (arm: boolean) => {
    const scene = new Scene();
    const seal = body();
    const map = { body: seal, terrorist: null, types: { seal: [seal], terrorist: [seal], escortees: [] }, textures: {}, textureFlags: {} } as unknown as LoadedMap;
    const remote = new RemotePlayers(scene);
    const gun = build(apart(), arm).gun;
    remote.setMap(map, DEFAULT_LIGHTING, () => ({ rifle: { object: gun, points: [] }, pistol: null }));
    for (const id of IDS) remote.setTeam(id, 'seal');
    const frame = (): void => remote.frame(1 / 60, IDS.map((id, i) => stateOf(id, [i * 10, 0, -100])), new PerspectiveCamera());
    frame();
    return { remote, frame, groups: (): Object3D[] => scene.children.filter((c) => c.name.startsWith('body ')) };
  };
  /** After a gate call: no walk of a body meets a member; every object (the run's mesh included) is on layer 0 as its verdict; the body holds the merge-off body's objects less the two pieces the run folded; the cameras' triangles are the merge-off body's. */
  const expectGate = (on: ReturnType<typeof rig>, off: ReturnType<typeof rig>, drawn: (index: number) => boolean, members: number): void => {
    const a = on.groups(), b = off.groups();
    expect(a).toHaveLength(IDS.length);
    a.forEach((g, i) => {
      const runs = flagged(g, RUN_DRAW);
      expect(flagged(g, RUN_MEMBER), `body ${i}: a walk meets no member`).toHaveLength(0);
      expect(runs, `body ${i} runs`).toHaveLength(members ? 1 : 0);
      expect(membersIn(g), `body ${i} members`).toHaveLength(members);
      for (const m of membersIn(g)) { expect(m.parent, `body ${i} member`).toBeNull(); expect(m.layers.mask, `body ${i} member`).toBe(0); }
      for (const r of runs) expect(r.layers.isEnabled(0), `body ${i} run`).toBe(drawn(i));
      g.traverse((o) => { expect(o.layers.isEnabled(0), `${g.name}/${o.name || o.type}`).toBe(drawn(i)); });
      expect(walked(g).length, `body ${i} objects`).toBe(walked(b[i]!).length - (members ? members - 1 : 0));
      expect(triangles(cameraDraws(g)), `body ${i} triangles`).toBe(triangles(cameraDraws(b[i]!)));
    });
  };

  it('off -> on -> off, and a weapon attached while the verdict stays on: no member in any body, every object as the gate', () => {
    const on = rig(true), off = rig(false);
    expectGate(on, off, () => true, 3);
    expect(membersIn(off.groups()[0]!)).toHaveLength(0);
    const both = (drawn: ((id: number) => boolean) | null): void => { on.remote.applyZoneGate(drawn); off.remote.applyZoneGate(drawn); };
    both((id) => id !== 2);                                   // body 0 off
    expectGate(on, off, (i) => i !== 0, 3);
    both(() => true);                                         // and on again
    expectGate(on, off, () => true, 3);
    both((id) => id !== 3);                                   // body 1 off
    expectGate(on, off, (i) => i !== 1, 3);
    both(null);                                               // the gate lifted
    expectGate(on, off, () => true, 3);
    // A weapon attached while the verdict stays on (a new kit: the old clones off, new ones on): walked again, still no member met.
    both((id) => id !== 3);
    for (const r of [on, off]) r.remote.setKit(2, [1, 2, 3, 4, 5]);
    both((id) => id !== 3);
    expectGate(on, off, (i) => i !== 1, 3);
    for (const r of [on, off]) r.remote.setKit(3, [1, 2, 3, 4, 5]);   // attached to the body the verdict has off
    both((id) => id !== 3);
    expectGate(on, off, (i) => i !== 1, 3);
    both(() => true);
    expectGate(on, off, () => true, 3);
  });
});
