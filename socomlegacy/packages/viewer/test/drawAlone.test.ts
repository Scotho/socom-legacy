import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import type { ZAnimLight } from '@s2u/scene';
import { EffectLights, MAX_LIGHTS } from '../src/effectLights';
import { heldAlone, holdAlone, holdsOn, releaseAlone } from '../src/drawAlone';

/**
 * XBOX-PERF piece 2, T3 (product track; the level-of-detail pool, `./lodPool`, stays switched off): a lit member is
 * drawn as before. A light's overlay re-draws its receiver through the receiver's own matrix, less-or-equal, offset
 * (`./effectLights` `passMaterial`): over a member the pool draws from its world-space copy the two need not agree.
 * So a light holds every mesh of its reach, counted, from its begin to its end, and the pool (T4) leaves a held mesh
 * to draw alone. A hold leaked on any path a light ends by would keep a member out of the pool for good.
 */

const flash: ZAnimLight = { flags: 0, node: null, atContext: false, offset: [0, 0, 0],
  rgb: [255, 200, 120], opacity: 64, blend: 0x48, ranges: [[0, 0, 5]], duration: 1 } as ZAnimLight;
const mesh = () => new Mesh(new BoxGeometry(), new MeshBasicMaterial());

/** A mesh at the origin and one 50 units off (out of a light's reach at the origin), the world named twice. */
function world(): { near: Mesh; far: Mesh; lights: EffectLights } {
  const root = new Group(), near = mesh(), far = mesh();
  far.position.x = 50;
  root.add(near, far);
  const lights = new EffectLights();
  lights.setReceivers(() => [root, root]);
  return { near, far, lights };
}

describe('a counted hold on a mesh (drawAlone)', () => {
  it('holds while any hold is open; a release past the last is nothing', () => {
    const m = mesh();
    expect([heldAlone(m), holdsOn(m)]).toEqual([false, 0]);
    holdAlone(m); holdAlone(m);
    expect([heldAlone(m), holdsOn(m)]).toEqual([true, 2]);
    releaseAlone(m);
    expect([heldAlone(m), holdsOn(m)]).toEqual([true, 1]);
    releaseAlone(m); releaseAlone(m);
    expect([heldAlone(m), holdsOn(m)]).toEqual([false, 0]);
    holdAlone(m);
    expect(holdsOn(m)).toBe(1);
  });
});

describe('the effect lights hold their reach (XBOX-PERF piece 2, T3)', () => {
  it('a light holds every mesh of its reach from its begin to its end, once: ended, cleared, its slot taken, the texture reset', () => {
    const { near, far, lights } = world();
    // The pre-warm pairs every receiver and holds none.
    lights.warmMeshes(); lights.warmDone();
    expect([holdsOn(near), holdsOn(far)]).toEqual([0, 0]);

    // Ended: held once (the world is named twice) while it lives, released when `alive` says no.
    let alive = true;
    lights.begin(flash, [0, 0, 0], () => alive);
    expect([holdsOn(near), holdsOn(far)]).toEqual([1, 0]);
    lights.update(0.1);
    expect(holdsOn(near)).toBe(1);
    alive = false;
    lights.update(0.1);
    expect([holdsOn(near), lights.stats().live]).toEqual([0, 0]);

    // Cleared (a round's reset, `Effects.reset` -> `clear`).
    lights.begin(flash, [0, 0, 0], () => true);
    lights.begin(flash, [0, 0, 0], () => true);
    expect(holdsOn(near)).toBe(2);                         // two lights, two holds
    lights.clear();
    expect(holdsOn(near)).toBe(0);

    // Its slot taken: the seventh light ends the first.
    lights.begin(flash, [0, 0, 0], () => true);
    for (let i = 1; i < MAX_LIGHTS; i++) lights.begin(flash, [50, 0, 0], () => true);
    expect([holdsOn(near), holdsOn(far)]).toEqual([1, MAX_LIGHTS - 1]);
    lights.begin(flash, [50, 0, 0], () => true);
    expect([holdsOn(near), holdsOn(far), lights.stats().live]).toEqual([0, MAX_LIGHTS, MAX_LIGHTS]);
    lights.clear();
    expect(holdsOn(far)).toBe(0);

    // The texture reset (a new map's `light_map.tif`, `Effects` -> `setTexture`).
    lights.begin(flash, [0, 0, 0], () => true);
    expect(holdsOn(near)).toBe(1);
    lights.setTexture(null);
    expect([holdsOn(near), lights.stats().live]).toEqual([0, 0]);
  });

  it('a light begun during the pre-warm holds its reach, and the pre-warm\'s end changes no hold', () => {
    const { near, lights } = world();
    lights.warmMeshes();
    lights.begin(flash, [0, 0, 0], () => true);
    expect(holdsOn(near)).toBe(1);
    lights.warmHide(); lights.warmDone();
    expect(holdsOn(near)).toBe(1);
    lights.clear();
    expect(holdsOn(near)).toBe(0);
  });
});
