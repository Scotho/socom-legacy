import { describe, expect, it } from 'vitest';
import { clutterFiled, probeGround, type ClutterPrototype, type WorldPoly } from '@s2u/scene';
import { groundGrid } from '../../src/mover';
import { clutterPieceOwner, clutterScaleInverse, floorGround, layoutGround } from '../../src/forge/ground';
import { clutterTargetRefusal, evenlyScaled, onlineCreatorLayoutRefusal, parseLayout } from '../../src/forge/layout';

/**
 * A placed prop placed as clutter (`Piece.clutter`; the Forge's owner (OT.R112), 2026-12-01: "make clutter work
 * the same way it works in the original game/engine"; research 422 section 3): a `CLUTTER.ZAR` record of its model --
 * no node, its collision its model's walk composed through its matrix and filed by the master root's box
 * (`@s2u/scene` `clutterInstanceCollision`, `clutterFiled`), one scale, out of reach of scripts.
 */

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** A column-major 4x4: a uniform scale `k` and a shift. */
const scaledAt = (k: number, x: number, y: number, z: number): number[] => [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, x, y, z, 1];

/**
 * A 20 x 20 floor polygon at height `y`, model space, wound with its own normal up as a `CLUTTER.ZAR` prop's top is (research
 * 281 s8, the clutter faces seated): its owner carries a node's flag word, and the down probe is one-sided on a node
 * (`@s2u/scene` probe.ts `firstHit`). (Was wound x0 z0, x1 z0, x1 z1, x0 z1: face down, an underside.)
 */
const deck = (y: number): WorldPoly => ({
  modelName: 'rock', path: 'rock', region: 0, ditype: 3, material: 0, ptcount: 4, cameratype: 0,
  points: new Float32Array([-10, y, -10, -10, y, 10, 10, y, 10, 10, y, -10]),
});
/**
 * The model `rock`'s walk: one owner at its root with the deck at height 10, its root box 20 x 20. Its flags active (bit 0)
 * and has-di (bit 12), as a node owning polygons carries them (`FUN_003130b0`, as `../../src/forge/ground.ts`
 * `PieceHull.noCollision` cites it): the probe's `modelGate` (`@s2u/scene` probe.ts, `NODE_HAS_DI`) passes no owner without bit 12, so at `flags: 1`
 * the deck was never a candidate and the probe found the floor alone.
 */
const ROCK: ClutterPrototype = {
  owners: [{ path: 'rock', modelName: 'rock', flags: 0x1001, world: Float32Array.from(IDENTITY), polys: [deck(10)], nodes: [] }],
  rootBox: new Float32Array([-10, 0, -10, 10, 10, 10]),
};

const layoutText = (piece: Record<string, unknown>, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ forge: 1, base: { kind: 'map', archive: 'MP2' }, pieces: [{ asset: 'MP2:rock', m: IDENTITY, ...piece }], spawns: [], ...extra });

describe('a prop placed as clutter', () => {
  it('the layout keeps clutter: true, refuses any other value, and is admitted online', () => {
    const l = parseLayout(layoutText({ clutter: true }));
    expect(l.pieces[0]!.clutter).toBe(true);
    expect(parseLayout(layoutText({})).pieces[0]!.clutter).toBeUndefined();
    expect(() => parseLayout(layoutText({ clutter: false }))).toThrow(/clutter/);
    expect(onlineCreatorLayoutRefusal(l)).toEqual([]);
    expect(onlineCreatorLayoutRefusal(parseLayout(layoutText({}))).some((d) => d.text.includes('clutter'))).toBe(false);
  });

  it('has no node: no collision switch, no load state, no pack content', () => {
    expect(() => parseLayout(layoutText({ clutter: true, collision: false }))).toThrow(/clutter/);
    expect(() => parseLayout(layoutText({ clutter: true, active: false }))).toThrow(/clutter/);
  });

  it('holds one scale: an even scale is kept, an uneven one refused', () => {
    expect(evenlyScaled(scaledAt(2, 5, 0, 5))).toBe(true);
    expect(evenlyScaled([2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1])).toBe(false);
    expect(parseLayout(layoutText({ clutter: true, m: scaledAt(2, 5, 0, 5) })).pieces[0]!.clutter).toBe(true);
    expect(() => parseLayout(layoutText({ clutter: true, m: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1] }))).toThrow(/scale/);
  });

  it('no switch, trigger or script reaches it', () => {
    const pieces = [{ asset: 'MP2:rock', m: IDENTITY, clutter: true as const }, { asset: 'MP2:crate', m: IDENTITY }];
    expect(clutterTargetRefusal({ pieces, switches: [{ piece: 0 } as never] })).toMatch(/clutter/);
    expect(clutterTargetRefusal({ pieces, triggers: [{ piece: 0, health: 1, armor: 0, shield: 0 }] })).toMatch(/clutter/);
    expect(clutterTargetRefusal({ pieces, mapScript: { steps: [{ do: 'hide', target: { piece: 0 } }] } as never })).toMatch(/clutter/);
    expect(clutterTargetRefusal({ pieces, switches: [{ piece: 1 } as never] })).toBeNull();
  });

  it("collides as a CLUTTER.ZAR record: its model's polygons through its matrix, filed by the root's box, named under clutter/", () => {
    const m = scaledAt(2, 100, 0, 50);
    const owner = clutterPieceOwner('rock', 3);
    expect(owner).toBe('clutter/rock#piece_3');
    const base = floorGround(800);
    const g = layoutGround(base, [{ owner, clutter: ROCK, modelName: 'rock', m }]);
    const own = g.owners.slice(base.owners.length);
    expect(own).toHaveLength(1);
    expect(own[0]!.path).toBe(owner);
    expect(own[0]!.filedByCover).toBe(true);
    expect(own[0]!.filed).toEqual(clutterFiled(ROCK.rootBox, Float32Array.from(m), clutterScaleInverse(m)));
    // The deck at model height 10, scaled by 2: 20 in the world, over the instance's place.
    expect(probeGround(groundGrid(g), 100, 50).map((h) => h.y)).toContain(20);
  });

  it("a model with no polygons places nothing in the hull", () => {
    const base = floorGround(800);
    const g = layoutGround(base, [{ owner: clutterPieceOwner('grass', 0), clutter: null, modelName: 'grass', m: IDENTITY }]);
    expect(g.owners.length).toBe(base.owners.length);
  });
});
