import { describe, expect, it } from 'vitest';
import { probeGround, type WorldPoly } from '@s2u/scene';
import { groundGrid } from '../../src/mover';
import { floorGround, layoutGround } from '../../src/forge/ground';
import { onlineCreatorLayoutRefusal, parseLayout } from '../../src/forge/layout';

/**
 * A placed prop's collision off (`Piece.collision` false; the Forge's owner (crispy, OT.R112), 2026-12-01: "make props
 * have no collision ... only if this is native to the engine"): the prop placed with no collision polygons, a node drawn
 * with no `di` as the disc's drawn-only geometry is (research 400) -- not a cleared `m_hasDI`, which the engine computes
 * from the polygons a node owns (`FUN_003130b0`, research 422 section 3). Absent: it collides, as before.
 */

/** A 20 x 20 floor polygon at height `y`, centred on the origin, in model space. */
const deck = (y: number): WorldPoly => ({
  modelName: 'crate', path: '', region: 0, ditype: 3, material: 0, ptcount: 4, cameratype: 0,
  points: new Float32Array([-10, y, -10, 10, y, -10, 10, y, 10, -10, y, 10]),
});
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

describe('a prop with its collision off', () => {
  it('the layout keeps collision: false, refuses any other value, and is held back online', () => {
    const text = (piece: Record<string, unknown>) => JSON.stringify({ forge: 1, base: { kind: 'map', archive: 'MP2' }, pieces: [{ asset: 'MP2:a_dumpster', m: IDENTITY, ...piece }], spawns: [] });
    const l = parseLayout(text({ collision: false }));
    expect(l.pieces[0]!.collision).toBe(false);
    expect(parseLayout(text({})).pieces[0]!.collision).toBeUndefined();
    expect(() => parseLayout(text({ collision: true }))).toThrow(/collision/);
    expect(onlineCreatorLayoutRefusal(l).some((d) => d.text.includes('collision'))).toBe(true);
    expect(onlineCreatorLayoutRefusal(parseLayout(text({}))).some((d) => d.text.includes('collision'))).toBe(false);
  });

  it('it is placed with no polygons and no owner (a node with no di); a solid one as before', () => {
    const base = floorGround(400);
    const solid = layoutGround(base, [{ owner: 'forge/piece_0', polys: [deck(10)], m: IDENTITY }]);
    const off = layoutGround(base, [{ owner: 'forge/piece_0', polys: [deck(10)], m: IDENTITY, noCollision: true }]);
    expect(solid.owners.some((o) => o.path === 'forge/piece_0')).toBe(true);
    expect(off.owners.some((o) => o.path === 'forge/piece_0')).toBe(false);
    expect(off.fields.length).toBe(base.fields.length);
  });

  it('the ground probe stands on a solid prop and passes through one with its collision off', () => {
    const base = floorGround(400);
    const heights = (noCollision: boolean) => probeGround(groundGrid(layoutGround(base, [
      { owner: 'forge/piece_0', polys: [deck(10)], m: IDENTITY, ...(noCollision ? { noCollision: true as const } : {}) },
    ])), 0, 0).map((h) => h.y);
    expect(heights(false)).toContain(10);
    expect(heights(true)).not.toContain(10);
  });

});
