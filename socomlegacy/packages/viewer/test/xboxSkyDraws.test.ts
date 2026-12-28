import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import type { LoadedMap } from '../src/loadMap';
import type { LoadedBody } from '../src/body';
import { prototypeDraws } from '../src/xboxPrototype/model';
import { worldPlacement } from '../src/xboxPrototype/worldPlacement';
import { worldChanges, worldFrame } from '../src/xboxPrototype/worldFrame';
import { facingPlacement } from '../src/xboxPrototype/facing';

const part = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: null,
  uvs: new Float32Array(6), indices: new Uint32Array([0, 1, 2]), textureName: null,
  fog: false, lit: false, order: 0, alternate: false, scroll: null };
const body = { parts: [], subMeshes: [], fittings: [], at: null } as unknown as LoadedBody;

describe('Xbox camera-follow draw shapes', () => {
  it('keeps the world chunk move path separate from visibility and moves only its own model', () => {
    const map = { origin: [10, 20, 30], textureFlags: {}, props: [], world: [
      { ...part, movePath: 'worldmodel/sky', switchPath: 'worldmodel/sky/clouds' }, part,
    ] } as unknown as LoadedMap;
    const [sky, ground] = prototypeDraws(map, body);
    expect(sky!.world).toMatchObject({ path: 'worldmodel/sky/clouds', movePath: 'worldmodel/sky' });
    const placed = worldPlacement({ ...sky!.world!, model: sky!.model });
    const journal = worldFrame(), changes = worldChanges();
    journal.move('worldmodel/sky', new Matrix4().makeTranslation(100, 200, 300).elements);
    placed.apply(changes.take(journal.frame));
    expect(new Vector3().setFromMatrixPosition(sky!.model).toArray()).toEqual([110, 220, 330]);
    expect(new Vector3().setFromMatrixPosition(ground!.model).toArray()).toEqual([10, 20, 30]);
    expect(placed.moved).toBe(true);
    journal.move('worldmodel/sky', new Matrix4().makeTranslation(-5, 6, 7).elements);
    journal.visible('worldmodel/sky/clouds', false);
    placed.apply(changes.take(journal.frame));
    expect(new Vector3().setFromMatrixPosition(sky!.model).toArray()).toEqual([5, 26, 37]);
    expect(placed.visible).toBe(false);
  });

  it('moves a facade child with its sky and faces the camera from the new position, without accumulating deltas', () => {
    const authored = new Matrix4().makeTranslation(1, 2, 3).elements;
    const map = { origin: [10, 20, 30], textureFlags: {}, world: [], props: [{ parts: [part],
      matrices: Float32Array.from(authored), paths: ['worldmodel/sky/sun'], facade: 2, order: 0, alternate: false,
    }] } as unknown as LoadedMap;
    const [sun] = prototypeDraws(map, body);
    expect(sun!.world).toMatchObject({ movePath: 'worldmodel/sky/sun' });
    const placed = worldPlacement({ ...sun!.world!, model: sun!.model });
    const facing = facingPlacement(sun!.model, sun!.facade!);
    const journal = worldFrame(), changes = worldChanges();
    for (const shift of [[100, 200, 300], [-5, 6, 7]]) {
      journal.move('worldmodel/sky', new Matrix4().makeTranslation(...shift as [number, number, number]).elements);
      placed.apply(changes.take(journal.frame));
      const expected = new Vector3(11, 22, 33).add(new Vector3(...shift));
      expect(facing.frame(expected.clone().add(new Vector3(0, 0, 100)))).toBe(true);
      expect(new Vector3().setFromMatrixPosition(sun!.model).toArray()).toEqual(expected.toArray());
      expect(new Vector3().setFromMatrixColumn(sun!.model, 2).toArray()).toEqual([0, 0, -1]);
    }
    expect([...map.props[0]!.matrices]).toEqual(authored);
  });
});
