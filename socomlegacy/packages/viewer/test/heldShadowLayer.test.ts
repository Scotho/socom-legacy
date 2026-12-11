import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, type Object3D } from 'three';
import { EMPTY_ITEM, type Loadout } from '@s2u/scene';
import { markCasters, SHADOW_LAYER } from '../src/charShadow';
import { cloneHeld } from '../src/sights';

/**
 * LATER 2271 (the performance lane's census): another player's held weapon drew into the page's own shadow map. The
 * own shadow is the local player's alone -- research 82 §6 (round 4): "Only the local player casts one" (`FUN_00599f00`
 * flags the first character's node and builds its map itself through `FUN_0031fac0`, D:L455857-455864 and
 * D:L221007-221014; `CWorld::AddChild`, `FUN_0031f240`, gives a flagged child a `CRenderMap` too) and "other SEALs never
 * get one". "The local player" is the note's reading of the controller's `+0x2c` check (research 450 §1: 1 for the
 * human controller's table, 0 for the AI's) -- a reading. The map draws the actor's own triangles (VU1 `0x40`), so
 * the viewer's layer holds "the SEAL (body, gear, rifle)" and nothing else (`./charShadow` `SHADOW_LAYER`'s doc). The page's own held model
 * (`WorldView.held`, one object a model) hangs on the page's body and is marked there (`markCasters`); a remote body's
 * weapon is a copy of that same object (`./sights` `cloneHeld`, `./remotePlayers` `hang` / `placeLauncher`), and
 * three's `clone` copies the layer mask -- so the copy must leave the layer.
 */

const kit = (...ids: number[]): Loadout => {
  const l = [...ids];
  while (l.length < 5) l.push(EMPTY_ITEM);
  return l as unknown as Loadout;
};

/** A held model as `./world` `held` builds one: a group of meshes, a kit node among them, one nested a level down. */
const heldModel = (name: string): Group => {
  const g = new Group();
  g.name = name;
  const geometry = new BoxGeometry(1, 1, 1);
  const body = new Mesh(geometry, new MeshBasicMaterial());
  const scope = new Mesh(geometry, new MeshBasicMaterial());
  scope.userData.node = 'scope';
  const inner = new Group();
  inner.add(new Mesh(geometry, new MeshBasicMaterial()));
  g.add(body, scope, inner);
  return g;
};

/** The page's own body: a mesh and a hand node holding `held` (`Play.setWeapon` hangs the shared object there). */
const localBody = (held: Object3D): { actor: Group; hand: Group } => {
  const actor = new Group();
  actor.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()));
  const hand = new Group();
  actor.add(hand);
  hand.add(held);
  return { actor, hand };
};

const everyObject = (root: Object3D): Object3D[] => { const all: Object3D[] = []; root.traverse((o) => { all.push(o); }); return all; };
const onShadow = (root: Object3D): boolean[] => everyObject(root).map((o) => o.layers.isEnabled(SHADOW_LAYER));
const onDrawn = (root: Object3D): boolean[] => everyObject(root).map((o) => o.layers.isEnabled(0));

describe('the own shadow\'s layer holds the local player\'s held weapon, never another body\'s copy (LATER 2271)', () => {
  it('a copy made for a remote body leaves the shadow layer on every object of its subtree; the page\'s own keeps it', () => {
    const shared = heldModel('sig_m4');
    const { actor } = localBody(shared);
    markCasters(actor);                                                  // the shadow's frame: the page's SEAL marked
    expect(onShadow(shared).every(Boolean)).toBe(true);                  // the page's own rifle casts (research 82 §6)
    const copy = cloneHeld(shared, kit(101, 15, 121), 101);              // `RemotePlayers.hang`'s rifle copy
    const remote = new Group();
    remote.add(copy);
    expect(everyObject(copy).length).toBe(everyObject(shared).length);
    expect(onShadow(copy)).toEqual(everyObject(copy).map(() => false));
    expect(onDrawn(copy).every(Boolean)).toBe(true);                     // still drawn in the world: only the shadow's layer left
    expect(onShadow(shared).every(Boolean)).toBe(true);                  // the page's own weapon untouched
  });

  it('the launcher\'s copy and a copy with no kit known leave it too (`placeLauncher`: cloneHeld(ref, null, id))', () => {
    const shared = heldModel('at4');
    markCasters(localBody(shared).actor);
    expect(onShadow(cloneHeld(shared, null, 120)).some(Boolean)).toBe(false);
    expect(onShadow(cloneHeld(shared, null, null)).some(Boolean)).toBe(false);
  });

  it('the mark does not come back: the next frames\' marking, a swap on the page\'s body, a re-hung kit', () => {
    const rifle = heldModel('sig_m4'), pistol = heldModel('sig_m9');
    const { actor, hand } = localBody(rifle);
    markCasters(actor);
    const copy = cloneHeld(rifle, kit(101, 15, 121), 101);
    const remote = new Group();
    remote.add(copy);
    for (let frame = 0; frame < 3; frame++) markCasters(actor);          // the shadow marks the page's body every frame
    expect(onShadow(copy).some(Boolean)).toBe(false);
    // The page's player swaps: the pistol in the hand, marked; the rifle off the body, its mark kept from before.
    hand.remove(rifle);
    hand.add(pistol);
    markCasters(actor);
    expect(onShadow(pistol).every(Boolean)).toBe(true);
    expect(onShadow(rifle).every(Boolean)).toBe(true);
    // The remote's kit re-hung (`hang` again: a new kit, a spawn): fresh copies of both shared models, neither marked.
    remote.remove(copy);
    const again = cloneHeld(rifle, kit(101, 15, 121), 101), side = cloneHeld(pistol, kit(101, 15, 121), 15);
    remote.add(again, side);
    expect(onShadow(again).some(Boolean)).toBe(false);
    expect(onShadow(side).some(Boolean)).toBe(false);
    // A copy of a copy (a model re-cloned from a remote's) stays off as well.
    expect(onShadow(cloneHeld(again, null, 101)).some(Boolean)).toBe(false);
    // The source marked again after the copy was made: the copy's mask is its own.
    markCasters(rifle);
    expect(onShadow(again).some(Boolean)).toBe(false);
  });
});
