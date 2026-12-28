import { describe, expect, it } from 'vitest';
import { Group, LessEqualDepth, Mesh, Object3D, PerspectiveCamera, PlaneGeometry, Scene, type Camera } from 'three';
import { MeshBasicNodeMaterial, WebGPURenderer } from 'three/webgpu';
import {
  consecutiveRuns, FITTING_STRIDE, installNodeOrderSort, nodeOrderCompare, nodeOrderRoot, NODE_ORDER, NODE_ORDER_BODY, NODE_ORDER_PARENT,
  OWN_VISUALS, tagHeldOrder, tagNodeOrder, type OpaqueItem,
} from '../src/bodyNodeOrder';
import { mergeSkins, type MergeSource } from '../src/bodyMerge';

/**
 * P-1b: a body's opaque pieces in stored node order (research 459, reading, pending review). A unit test cannot rasterize
 * (no GPU here), so "seen" is asserted through what decides it: the later piece draws later -- unmerged by the sort, merged
 * by its triangles' place in the one draw -- and the opaque pass's depth test is LessEqual (the later of equal depths kept).
 */
const item = (object: Object3D, z: number): OpaqueItem => ({ object, groupOrder: 0, renderOrder: 0, z, id: object.id });
/** three r186's `painterSortStable` (RenderList.js L14-33): today's opaque order. */
const threeOpaque = (a: OpaqueItem, b: OpaqueItem): number => a.groupOrder !== b.groupOrder ? a.groupOrder - b.groupOrder
  : a.renderOrder !== b.renderOrder ? a.renderOrder - b.renderOrder : a.z !== b.z ? a.z - b.z : a.id - b.id;
const byOwnZ = nodeOrderCompare((i) => i.z);

describe('P-1b: the order -- stored node order inside a body', () => {
  it('one body\'s pieces sort by their node index, whatever their own depths and ids', () => {
    const body = new Group();
    const pieces = [5, 1, 3, 2, 4].map((order) => { const m = new Object3D(); tagNodeOrder(m, body, order); return m; });
    // the root's depth for every piece: one key, so only the node index orders them
    const sorted = pieces.map((p, i) => item(p, 0.9 - i * 0.1)).sort(nodeOrderCompare(() => 0.5));
    expect(sorted.map((i) => i.object.userData[NODE_ORDER])).toEqual([1, 2, 3, 4, 5]);
  });

  it('gear holders\' pieces come before the body\'s own visuals (459: bone children first), each in stored order', () => {
    expect(2 * FITTING_STRIDE + 999).toBeLessThan(OWN_VISUALS);
    const body = new Group();
    const own = new Object3D(), gear0 = new Object3D(), gear1 = new Object3D();
    tagNodeOrder(own, body, OWN_VISUALS + 0); tagNodeOrder(gear1, body, 1 * FITTING_STRIDE + 0); tagNodeOrder(gear0, body, 0 * FITTING_STRIDE + 3);
    const sorted = [item(own, 0), item(gear1, 0), item(gear0, 0)].sort(byOwnZ).map((i) => i.object);
    expect(sorted).toEqual([gear0, gear1, own]);
  });

  it('an untagged object sorts exactly as three\'s painterSortStable, among untagged objects', () => {
    const objects = Array.from({ length: 40 }, () => new Object3D());
    const items = objects.map((o, i) => ({ object: o, groupOrder: i % 2, renderOrder: i % 3, z: (i * 7919) % 5 / 4, id: o.id }));
    const ours = [...items].sort(byOwnZ).map((i) => i.id), threes = [...items].sort(threeOpaque).map((i) => i.id);
    expect(ours).toEqual(threes);
  });

  it('two bodies at one depth never interleave: the body id splits them before the node index', () => {
    const a = new Group(), b = new Group();
    const a1 = new Object3D(), a2 = new Object3D(), b1 = new Object3D();
    tagNodeOrder(a1, a, 1); tagNodeOrder(a2, a, 2); tagNodeOrder(b1, b, 1);
    const sorted = [item(a2, 0), item(b1, 0), item(a1, 0)].sort(nodeOrderCompare(() => 0)).map((i) => i.object);
    expect(sorted.indexOf(a1) + 1).toBe(sorted.indexOf(a2));
  });
});

describe('P-1b: the tie (459) -- the later of a coplanar opaque pair is seen', () => {
  const coplanarPair = () => {
    const scene = new Scene(), body = new Group();
    scene.add(body);
    const make = (name: string, order: number) => {
      const m = new Mesh(new PlaneGeometry(1, 1), new MeshBasicNodeMaterial());
      m.name = name; tagNodeOrder(m, body, order); body.add(m);
      return m;
    };
    // the EARLIER piece is made second, so three's object id favours neither
    const later = make('mouth (later in stored order)', OWN_VISUALS + 7);
    const earlier = make('facemap (earlier in stored order)', OWN_VISUALS + 6);
    scene.updateMatrixWorld(true);
    return { scene, earlier, later };
  };

  it('today (three\'s sort) can draw the earlier piece last, so the earlier wins the tie: the departure fixed', () => {
    const { earlier, later } = coplanarPair();
    const drawn = [item(later, 0.5), item(earlier, 0.6)].sort(threeOpaque).map((i) => i.object);
    expect(drawn[drawn.length - 1]).toBe(earlier);
  });

  it('unmerged, the node order draws the LATER piece last whatever the centre depths', () => {
    const { earlier, later } = coplanarPair();
    for (const [zl, ze] of [[0.5, 0.6], [0.6, 0.5], [0.5, 0.5]] as const) {
      const drawn = [item(later, zl), item(earlier, ze)].sort(nodeOrderCompare(() => 0.25)).map((i) => i.object);
      expect(drawn.map((m) => m.name)).toEqual([earlier.name, later.name]);
    }
  });

  it('merged, the later source\'s triangles come after the earlier one\'s in the one draw', () => {
    const tri = (texture: string): MergeSource => ({ textureName: texture, positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: new Float32Array(9), uvs: new Float32Array(6), colors: null, skinIndex: new Uint16Array(12), skinWeight: new Float32Array(12),
      indices: new Uint32Array([0, 1, 2]) });
    const [m] = mergeSkins([tri('facemap'), tri('mouth')], 1);
    expect(m!.textures).toEqual(['facemap', 'mouth']);
    expect([...m!.indices]).toEqual([0, 1, 2, 3, 4, 5]);
    expect([...m!.texSlot]).toEqual([0, 0, 0, 1, 1, 1]);
  });

  it('the opaque pass tests LessEqual, so the later of two equal depths is the one kept', () => {
    expect(new MeshBasicNodeMaterial().depthFunc).toBe(LessEqualDepth);
  });
});

describe('P-1b: the pieces left out -- runs are CONSECUTIVE, a piece that cannot merge breaks them', () => {
  it('same-key pieces merge only while adjacent; a null key is a run of its own', () => {
    const keys = ['a', 'a', null, 'a', 'b', 'b', 'a'];
    const runs = consecutiveRuns(keys, (k) => k);
    expect(runs.map((r) => [r.key, r.first, r.members.length])).toEqual([['a', 0, 2], [null, 2, 1], ['a', 3, 1], ['b', 4, 2], ['a', 6, 1]]);
  });
  it('two null-key pieces in a row stay two runs', () => {
    expect(consecutiveRuns([null, null], (k) => k)).toHaveLength(2);
  });
});

describe('P-1b: the sort as installed -- the body root\'s depth through the render\'s own camera', () => {
  const fakeRenderer = () => {
    let sort: ((a: OpaqueItem, b: OpaqueItem) => number) | null = null;
    const r = {
      inner: null as null | (() => void), seen: [] as string[],
      setOpaqueSort(f: typeof sort) { sort = f; },
      render(_s: Scene | Object3D, camera: Camera): unknown { r.inner?.(); r.seen.push(camera.name); return undefined; },
      sort: () => sort!,
    };
    return r;
  };
  const camAt = (name: string, z: number): PerspectiveCamera => {
    const c = new PerspectiveCamera(60, 1, 0.1, 100); c.name = name; c.position.set(0, 0, z); c.updateMatrixWorld(true); return c;
  };

  it('a tagged piece takes its root\'s depth, an untagged one its own z', () => {
    const r = fakeRenderer();
    installNodeOrderSort(r);
    const near = new Group(), far = new Group();
    near.position.set(0, 0, -2); far.position.set(0, 0, -20); near.updateMatrixWorld(true); far.updateMatrixWorld(true);
    const pn = new Object3D(), pf = new Object3D(), loose = new Object3D();
    tagNodeOrder(pn, near, 1); tagNodeOrder(pf, far, 1);
    let order: Object3D[] = [];
    // its own z says far first; the roots say near first
    r.inner = () => { order = [item(pf, 0.1), item(pn, 0.9)].sort(r.sort()).map((i) => i.object); };
    r.render(new Scene(), camAt('main', 0));
    expect(order).toEqual([pn, pf]);
    expect([item(loose, 0.3), item(loose, 0.3)].sort(r.sort())).toHaveLength(2);   // outside a render: three's z
  });

  it('a nested render uses its own camera and gives the outer one back', () => {
    const r = fakeRenderer();
    installNodeOrderSort(r);
    const a = new Group(), b = new Group();
    a.position.set(0, 0, -5); b.position.set(0, 0, -10); a.updateMatrixWorld(true); b.updateMatrixWorld(true);
    const pa = new Object3D(), pb = new Object3D();
    tagNodeOrder(pa, a, 1); tagNodeOrder(pb, b, 1);
    const front = new PerspectiveCamera(60, 1, 0.1, 100); front.name = 'front'; front.updateMatrixWorld(true);
    const back = new PerspectiveCamera(60, 1, 0.1, 100); back.name = 'back'; back.position.set(0, 0, -15); back.rotation.y = Math.PI; back.updateMatrixWorld(true);
    const orders: string[][] = [];
    const sortNow = () => orders.push([item(pa, 0), item(pb, 0)].sort(r.sort()).map((i) => (i.object === pa ? 'a' : 'b')));
    let depth = 0;
    r.inner = () => {
      if (depth++ === 0) { r.render(new Scene(), back); sortNow(); }   // the outer render sorts AFTER the nested one
      else sortNow();
    };
    r.render(new Scene(), front);
    expect(orders).toEqual([['b', 'a'], ['a', 'b']]);   // nested (back camera): b nearer; outer (front): a nearer
  });

  it('tags live on userData under the exported keys', () => {
    const body = new Group(), m = new Object3D();
    tagNodeOrder(m, body, 42);
    expect(m.userData[NODE_ORDER_BODY]).toBe(body);
    expect(m.userData[NODE_ORDER]).toBe(42);
  });

  it('nodeOrderRoot: a body tag names its body; a held tag its parent; neither, or a flag with no parent, none', () => {
    const body = new Group(), weapon = new Group();
    const piece = new Object3D(); tagNodeOrder(piece, body, 3);
    expect(nodeOrderRoot(piece)).toBe(body);
    const held = new Object3D(); tagHeldOrder(held, 2);
    expect(held.userData[NODE_ORDER]).toBe(2);
    expect(held.userData[NODE_ORDER_PARENT]).toBe(true);
    expect(nodeOrderRoot(held)).toBeUndefined();             // not hung yet: three's own keys
    weapon.add(held);
    expect(nodeOrderRoot(held)).toBe(weapon);
    const both = new Object3D(); tagNodeOrder(both, body, 1); tagHeldOrder(both, 1); weapon.add(both);
    expect(nodeOrderRoot(both)).toBe(body);                  // the body's tag first: a body's pieces as before
    const loose = new Object3D(); weapon.add(loose);
    expect(nodeOrderRoot(loose)).toBeUndefined();
  });
});

describe('P-1b: the real renderer can take the sort', () => {
  it("three's WebGPURenderer has setOpaqueSort and render, so createRenderer's guard always installs it on a page", () => {
    expect(typeof (WebGPURenderer.prototype as unknown as { setOpaqueSort?: unknown }).setOpaqueSort).toBe('function');
    expect(typeof WebGPURenderer.prototype.render).toBe('function');
  });
});
