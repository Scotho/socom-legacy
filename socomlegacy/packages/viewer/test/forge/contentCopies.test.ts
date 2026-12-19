import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import { swapCopyVisual } from '../../src/forge/contentCopies';

/**
 * A placed project prop drawn anew after its collision is saved (the Forge's owner (crispy, OT.R112), 2026-12-17: "when I edit a collision
 * in the asset mode, and hit save, the geometry goes away in the viewport for all modes"): a copy's model is a clone of
 * its template, its geometry the template's and every other clone's, so swapping it frees only what the copy owns.
 */
describe('a placed copy drawn anew', () => {
  const template = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  const copyOf = (own?: () => void): Group => {
    const g = new Group();
    g.add(template.clone());
    if (own) g.userData['dispose'] = own;
    return g;
  };
  it('never frees the template\'s geometry its clones share', () => {
    const freed = vi.fn();
    template.geometry.addEventListener('dispose', freed);
    const placed = copyOf(), fresh = copyOf();
    swapCopyVisual(placed, fresh);
    expect(freed).not.toHaveBeenCalled();
    expect(placed.children).toHaveLength(1);
    expect((placed.children[0] as Mesh).geometry).toBe(template.geometry);
    expect(fresh.children).toHaveLength(0);
  });
  it('frees what the old copy owned (its stand-in), and keeps the fresh one\'s to free later', () => {
    const oldOwn = vi.fn(), freshOwn = vi.fn();
    const placed = copyOf(oldOwn), fresh = copyOf(freshOwn);
    swapCopyVisual(placed, fresh);
    expect(oldOwn).toHaveBeenCalledTimes(1);
    expect(placed.userData['dispose']).toBe(freshOwn);
    expect(freshOwn).not.toHaveBeenCalled();
  });
});
