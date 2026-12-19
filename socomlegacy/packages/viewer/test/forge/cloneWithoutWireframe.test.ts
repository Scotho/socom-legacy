import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import { WORLD_WIREFRAME_OVERLAY } from '../../src/world';
import { cloneWithoutWireframe } from '../../src/forge/pieces';

/**
 * A placed prop is a clone of its template (`PieceLibrary.modelOf`); the template's world draws its wireframe as overlay
 * meshes in its own group, made once and shown or hidden on the template alone. A clone that copied them kept them drawn
 * whatever the view's Wireframe (the Forge's owner (crispy, OT.R112), 2026-12-17: "Why do imported 3d meshes have their wireframe on
 * them, even shows during gameplay?"): a copy takes the template's model, never its overlays.
 */
describe('a placed copy of a prop template', () => {
  it('copies the model and leaves the world\'s wireframe overlays out', () => {
    const template = new Group();
    const body = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    const wire = new Mesh(body.geometry, new MeshBasicMaterial({ wireframe: true }));
    wire.userData[WORLD_WIREFRAME_OVERLAY] = true;
    const inner = new Group();
    const innerWire = wire.clone();
    innerWire.userData[WORLD_WIREFRAME_OVERLAY] = true;
    inner.add(innerWire);
    template.add(body, wire, inner);
    const copy = cloneWithoutWireframe(template);
    const kept: Mesh[] = [];
    copy.traverse((o) => { if ((o as Mesh).isMesh) kept.push(o as Mesh); });
    expect(kept).toHaveLength(1);
    expect(kept[0]!.geometry).toBe(body.geometry);
    expect(template.children).toHaveLength(3);                 // the template keeps its own
  });
});
