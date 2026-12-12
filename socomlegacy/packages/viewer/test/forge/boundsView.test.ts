import { describe, expect, it } from 'vitest';
import { Box3, BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { BoundsView, boxEdges, mapPropBoxes } from '../../src/forge/boundsView';

/**
 * The Draw menu's Object bounds (2026-12-11: "add a new draw toggle, that draws object/prop bounding boxes"): every box's
 * twelve edges in one drawing, and the map's own props' boxes read off the drawn world, each placement's meshes as one.
 */
describe('object bounds view', () => {
  const shownAll = (): boolean => true;
  const mat = new MeshBasicMaterial();

  it('draws a box as its twelve edges', () => {
    const edges = boxEdges([new Box3(new Vector3(0, 0, 0), new Vector3(1, 2, 3))]);
    expect(edges.length).toBe(12 * 2 * 3);
    // Every end is a corner of the box.
    for (let i = 0; i < edges.length; i += 3) {
      expect([0, 1]).toContain(edges[i]);
      expect([0, 2]).toContain(edges[i + 1]);
      expect([0, 3]).toContain(edges[i + 2]);
    }
    // Each edge runs along one axis alone.
    for (let i = 0; i < edges.length; i += 6) {
      const changed = [0, 1, 2].filter((k) => edges[i + k] !== edges[i + 3 + k]);
      expect(changed).toHaveLength(1);
    }
  });

  it('reads one box per map prop placement, its meshes together', () => {
    const world = new Group();
    // One placement drawn as two meshes (a tent's parts): one box round both.
    for (const x of [10, 12]) {
      const m = new Mesh(new BoxGeometry(2, 2, 2), mat);
      m.position.set(x, 0, 0);
      m.userData['forgeBaseProp'] = { prop: 0, index: 0 };
      world.add(m);
    }
    // A shared draw of another prop at two placements: a box each.
    const inst = new InstancedMesh(new BoxGeometry(2, 2, 2), mat, 2);
    inst.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, 0));
    inst.setMatrixAt(1, new Matrix4().makeTranslation(5, 0, 0));
    inst.userData['forgeBaseProp'] = { prop: 1 };
    world.add(inst);
    // The world's own geometry: no prop, no box.
    world.add(new Mesh(new BoxGeometry(100, 1, 100), mat));
    const boxes = mapPropBoxes(world, shownAll);
    expect(boxes).toHaveLength(3);
    const tent = boxes.find((b) => b.min.x === 9)!;
    expect(tent.max.toArray()).toEqual([13, 1, 1]);
    expect(boxes.some((b) => b.min.x === 4 && b.max.x === 6)).toBe(true);
  });

  it('leaves out a prop not drawn: hidden, or squashed to nothing', () => {
    const world = new Group();
    const hidden = new Mesh(new BoxGeometry(2, 2, 2), mat);
    hidden.userData['forgeBaseProp'] = { prop: 0, index: 0 };
    hidden.visible = false;
    world.add(hidden);
    const inst = new InstancedMesh(new BoxGeometry(2, 2, 2), mat, 1);
    inst.setMatrixAt(0, new Matrix4().makeScale(0, 0, 0));
    inst.userData['forgeBaseProp'] = { prop: 1 };
    world.add(inst);
    const visible = (o: { visible: boolean; parent: unknown }): boolean => o.visible;
    expect(mapPropBoxes(world, visible as never)).toEqual([]);
  });

  it('draws every box given in one line drawing, and nothing for none', () => {
    const v = new BoundsView();
    v.set([new Box3(new Vector3(0, 0, 0), new Vector3(1, 1, 1)), new Box3(new Vector3(2, 2, 2), new Vector3(3, 3, 3))]);
    expect(v.lines.geometry.getAttribute('position').count).toBe(2 * 24);
    v.set([]);
    expect(v.lines.geometry.getAttribute('position').count).toBe(0);
    v.dispose();
  });
});
