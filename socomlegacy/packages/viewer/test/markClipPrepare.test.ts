import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial } from 'three';
import { MarkClipper, markClipGeometry, markFrame, type MarkFrame } from '../src/markClip';

/**
 * LATER 2062 (the first-burst hitch, FIRSTBURST-HITCH-1c16923): the clip's per-geometry triangle index and each mesh's
 * placements were built inside the first clip that reached them -- and `gather` reached EVERY visible colour mesh of
 * the world before any box test, so the first mark of a match indexed the whole visible world in the frame that fired
 * the round (37-49 ms on M51; later hitches were meshes hidden then: LOD bands, switched chunks). Product track: when
 * the index is built moves; what a mark keeps does not. Measured as work (`MarkClipper.work`), never as wall time.
 */

type V3 = [number, number, number];

/** A flat square of `n x n` quads in the plane y = `y`, centred on (`cx`, `cz`), facing up, its colour by height. */
function floor(cx: number, cz: number, y: number, size: number, n: number): Mesh {
  const positions: number[] = [], colours: number[] = [], index: number[] = [];
  const step = size / n;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      positions.push(cx - size / 2 + i * step, y, cz - size / 2 + j * step);
      const v = 0.3 + 0.4 * ((i * 7 + j * 3) % 11) / 11;
      colours.push(v, v * 0.9, v * 0.8, 1);
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const a = i * (n + 1) + j, b = a + 1, c = a + n + 1, d = c + 1;
      index.push(a, b, d, a, d, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
  g.setAttribute('color', new BufferAttribute(Float32Array.from(colours), 4));
  g.setIndex(index);
  return new Mesh(g, new MeshBasicMaterial());
}

/** Three floors far apart, a hidden one (a LOD band switched off), and an instanced prop of four placements. */
function world(): { root: Group; hidden: Mesh } {
  const root = new Group();
  root.add(floor(0, 0, 0, 64, 16), floor(500, 0, 2, 64, 16), floor(0, 500, -1, 64, 16));
  const hidden = floor(-500, 0, 0, 64, 16);
  hidden.visible = false;
  root.add(hidden);
  const box = floor(0, 0, 0, 2, 2);
  const inst = new InstancedMesh(box.geometry, new MeshBasicMaterial(), 4);
  [[10, 1, 10], [20, 1, 10], [500, 3, 10], [10, 0, 500]].forEach(([x, y, z], i) => inst.setMatrixAt(i, new Matrix4().makeTranslation(x!, y!, z!)));
  root.add(inst);
  root.updateMatrixWorld(true);
  return { root, hidden };
}

/** A round straight down onto (x, z) from above. */
const down = (x: number, z: number, y = 0): MarkFrame => markFrame([x, y, z], [0, 1, 0], [0, -1, 0], 2);

/** The mark's buffers as the draw reads them: positions, uvs and colours up to the draw range. */
function snapshot(g: BufferGeometry): number[] {
  const out: number[] = [];
  const end = g.drawRange.count;
  const index = g.getIndex()!;
  for (let i = 0; i < end; i++) {
    const v = index.getX(i);
    for (const name of ['position', 'uv', 'color'] as const) {
      const a = g.getAttribute(name);
      for (let k = 0; k < a.itemSize; k++) out.push(a.array[v * a.itemSize + k]!);
    }
  }
  return out;
}

const MARKS: MarkFrame[] = [down(1.3, 2.7), down(-20.1, 11.4), down(500.4, -3.2, 2), down(0.6, 499.1, -1), down(10.2, 10.3, 1), down(31.9, -31.9)];

describe('LATER 2062: the clip index is built outside the firing frame', () => {
  it('prepare() builds every colour mesh\'s index and placements -- hidden ones too -- so a later clip builds none', () => {
    const { root, hidden } = world();
    const clipper = new MarkClipper(root);
    const made = clipper.prepare();
    expect(made.geometries).toBeGreaterThanOrEqual(5);   // three floors, the hidden one, the prop's box
    expect(made.triangles).toBeGreaterThan(0);
    const before = { ...clipper.work };
    const g = markClipGeometry();
    for (const f of MARKS) clipper.clip(f, g, 0);
    hidden.visible = true;                                  // the LOD band switched on mid-match
    clipper.clip(down(-500.2, 1.1), g, 0);
    expect(clipper.work.indexBuilds).toBe(before.indexBuilds);
    expect(clipper.work.entryBuilds).toBe(before.entryBuilds);
  });

  it('without prepare(), a clip builds the index only of geometries its box touches (the box test before indexOf)', () => {
    const { root } = world();
    const clipper = new MarkClipper(root);
    const g = markClipGeometry();
    clipper.clip(down(1.3, 2.7), g, 0);                     // over the first floor only
    expect(clipper.work.indexBuilds).toBe(1);
  });

  it('the marks are IDENTICAL with the index built early (prepare) and built lazily (the first clip)', () => {
    const early = new MarkClipper(world().root);
    early.prepare();
    const lazy = new MarkClipper(world().root);
    const ge = markClipGeometry(), gl = markClipGeometry();
    for (const f of MARKS) {
      const ke = early.clip(f, ge, 0.01), kl = lazy.clip(f, gl, 0.01);
      expect(ke).toBe(kl);
      expect(snapshot(ge)).toEqual(snapshot(gl));
      expect([...early.centre]).toEqual([...lazy.centre]);
      expect(early.lastNodePath).toBe(lazy.lastNodePath);
    }
  });

  it('a moved mesh redoes only its placements (entryOf), never its index', () => {
    const { root } = world();
    const clipper = new MarkClipper(root);
    clipper.prepare();
    const before = { ...clipper.work };
    root.children[1]!.position.x += 3;
    root.updateMatrixWorld(true);
    clipper.clip(down(503.4, 0.2, 2), markClipGeometry(), 0);
    expect(clipper.work.indexBuilds).toBe(before.indexBuilds);
    expect(clipper.work.entryBuilds).toBe(before.entryBuilds + 1);
  });
});

/**
 * The fresh review's blocker at b90192344c: a match's mount (`../src/matchMount`) makes the clipper over the world's
 * group while it is still EMPTY -- `buildWorld` only queues each object's add (`revealWorld`, `revealProps`) and the
 * mount runs the queue afterwards -- so a `prepare()` at the clipper's making walks nothing and the first mark of a
 * match still builds its index in the firing frame. The mount prepares after its reveal loop.
 */
describe('LATER 2062: a match prepares AFTER its world is revealed', () => {
  it('prepare() over a group not yet revealed builds nothing; after the reveal it builds all, and the first mark none', () => {
    const { root: source } = world();
    const root = new Group();
    const reveal = [...source.children].map((c) => () => { root.add(c); });   // the world's queue: built, not yet added
    const clipper = new MarkClipper(root);
    expect(clipper.prepare().meshes).toBe(0);               // where the patch first called it in a match: an empty walk
    for (const add of reveal) add();
    root.updateMatrixWorld(true);
    expect(clipper.prepare().geometries).toBeGreaterThanOrEqual(5);
    const before = { ...clipper.work };
    clipper.clip(down(1.3, 2.7), markClipGeometry(), 0);
    expect(clipper.work.indexBuilds).toBe(before.indexBuilds);
    expect(clipper.work.entryBuilds).toBe(before.entryBuilds);
  });

  it("the wiring: the mount calls the clipper's prepare() after its reveal loop, and setWorld makes no empty walk", () => {
    const src = (f: string): string => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src', f), 'utf8');
    const mount = src('matchMount.ts');
    const reveal = mount.indexOf('for (const add of [...built.revealWorld, ...built.revealProps])');
    const prepare = mount.indexOf('.clipper.prepare()');
    expect(reveal).toBeGreaterThan(-1);
    expect(prepare).toBeGreaterThan(reveal);                // after the queue has run, never before
    expect(mount.indexOf('.clipper.prepare()', prepare + 1)).toBe(-1);
    const firearm = src('matchFirearm.ts');
    const setWorld = firearm.slice(firearm.indexOf('setWorld: (built) => {'), firearm.indexOf('setView: (map) => {'));
    expect(setWorld).toContain('new MarkClipper(built.group)');
    expect(setWorld).not.toContain('.prepare()');           // the group is empty there on both pages
  });
});
