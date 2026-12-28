import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Scene, type Object3D } from 'three';
import { markCasters, SHADOW_LAYER } from '../src/charShadow';
import { AMMO_BUNDLE_MODEL_READING, dropModels } from '../src/drops';
import { dropCopy } from '../src/sights';

/**
 * LATER 2271, its second stray class: a world drop is a copy of the page's own held model (`WorldView.held`, one object
 * a model, hung on the page's body and put on `SHADOW_LAYER` there by `markCasters`), and three's `clone` copies the
 * layer mask -- so a weapon lying in the world drew into the page's own shadow map. Research 82 §6 (round 4): only the
 * local player casts, the map drawing the actor's own triangles (VU1 `0x40`); a weapon on the ground is no part of the
 * actor, the page's own dropped weapon included (OBF-15: its dead body stops drawing it, the room's drop is the one seen).
 *
 * The copy is made on the page's side (`./sights` `dropCopy`, the factory both pages hand `dropModels`): `./drops` is
 * inside the shared sim's headless boundary (`test/simBoundary.test.ts`) and knows no shadow.
 */

const geometry = new BoxGeometry(1, 1, 1);
/** A held model as `./world` `held` builds one: meshes, one nested a level down. */
const heldModel = (name: string): Group => {
  const g = new Group();
  g.name = name;
  const inner = new Group();
  inner.add(new Mesh(geometry, new MeshBasicMaterial()));
  g.add(new Mesh(geometry, new MeshBasicMaterial()), inner);
  return g;
};

const everyObject = (root: Object3D): Object3D[] => { const all: Object3D[] = []; root.traverse((o) => { all.push(o); }); return all; };
const onShadow = (root: Object3D): boolean[] => everyObject(root).map((o) => o.layers.isEnabled(SHADOW_LAYER));
const onDrawn = (root: Object3D): boolean[] => everyObject(root).map((o) => o.layers.isEnabled(0));

/** The kit table's item -> `ModelName` (`./loadout` `slotModel`'s), as `dropModels` reads it. */
const table = { arsenal: { items: new Map([[62, { model: 'm4Acarbine_sd' }], [6, { model: 'sig_m9' }]]) } } as never;

/**
 * The page's held models and its body: the rifle in the hand and the pistol on its mount, both marked as the shadow's
 * frame marks them; the box hung too, so its shared model carries the mark as a held model may.
 */
const page = () => {
  const models = new Map<string, Group>([
    ['m4Acarbine_sd', heldModel('m4Acarbine_sd')], ['sig_m9', heldModel('sig_m9')], [AMMO_BUNDLE_MODEL_READING, heldModel(AMMO_BUNDLE_MODEL_READING)],
  ]);
  const actor = new Group();
  for (const m of models.values()) actor.add(m);
  markCasters(actor);
  for (const m of models.values()) expect(onShadow(m).every(Boolean)).toBe(true);
  const view: { held(model: string): Group | null } | null = { held: (m) => models.get(m) ?? null };
  // `main.ts` and `matchMount.ts` hand `dropModels` this one factory (`test/matchMount.test.ts`'s PF-34 pin holds both).
  const held = (m: string, item?: number): Object3D | null => dropCopy(view?.held(m) ?? null, item);
  return { models, actor, held };
};

const src = (f: string): string => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

describe('a world drop is off the own shadow\'s layer (LATER 2271; research 82 §6)', () => {
  for (const which of ['main.ts', 'matchMount.ts']) {
    it(`${which}'s factory: a weapon's drop (\`model\`) and a bundle (\`bundle\`) leave the layer on every object`, () => {
      const { models, held } = page();
      const scene = new Scene();
      const deps = dropModels(scene, () => table, held);
      const rifle = deps.model(62) as unknown as Object3D, pistol = deps.model(6) as unknown as Object3D;
      const box = deps.bundle!() as unknown as Object3D;
      for (const o of [rifle, pistol, box]) {
        expect(o.parent).toBe(scene);
        expect(onShadow(o)).toEqual(everyObject(o).map(() => false));
        expect(onDrawn(o).every(Boolean)).toBe(true);                   // still drawn in the world
      }
      for (const m of models.values()) expect(onShadow(m).every(Boolean)).toBe(true);   // the page's own models keep it
      expect(src(which)).toMatch(/\(m, item, own\) => dropCopy\(view\?\.held\(m\) \?\? null, item, own \? loadouts\.loadout\(\) : null\)/);
    });
  }

  it('dropCopy is a fresh copy every call (LATER 922: a taken drop\'s copy is released), none for no model', () => {
    const shared = heldModel('m4Acarbine_sd');
    markCasters(shared);
    const a = dropCopy(shared)!, b = dropCopy(shared)!;
    expect(a).not.toBe(shared);
    expect(a).not.toBe(b);
    expect(onShadow(a).some(Boolean) || onShadow(b).some(Boolean)).toBe(false);
    expect(onShadow(shared).every(Boolean)).toBe(true);
    expect(dropCopy(null)).toBeNull();
  });

  it('the page\'s own weapon once dropped is a drop like any other; the weapon still on the body keeps the layer', () => {
    const { models, actor, held } = page();
    const scene = new Scene();
    scene.add(actor);
    const deps = dropModels(scene, () => table, held, undefined, () => undefined);   // OBF-15's own-drop hook lent
    const dropped = deps.model(62) as unknown as Object3D;           // the own death's rifle, laid by the room
    markCasters(actor);                                              // the next frame's marking of the body
    expect(onShadow(dropped).some(Boolean)).toBe(false);
    expect(onShadow(models.get('sig_m9')!).every(Boolean)).toBe(true);
    expect(onShadow(models.get('m4Acarbine_sd')!).every(Boolean)).toBe(true);
  });

  it('a drop picked up again: its copy leaves the scene, and the body hangs the shared model, marked at the next frame', () => {
    const { models, held } = page();
    const scene = new Scene();
    const deps = dropModels(scene, () => table, held);
    const dropped = deps.model(62) as unknown as Object3D;
    deps.remove(dropped);                                            // the pickup took it: out of the world
    expect(dropped.parent).toBeNull();
    // The new kit's rifle is `WorldView.held`'s shared model (`./matchFirearm` `hangKit`), never the drop's copy; a
    // respawned body with it unmarked (as a model first hung) is marked by the shadow's next `markCasters`.
    const rifle = models.get('m4Acarbine_sd')!;
    rifle.removeFromParent();
    rifle.traverse((o) => { o.layers.disable(SHADOW_LAYER); });
    const body = new Group();
    body.add(rifle);
    markCasters(body);
    expect(onShadow(rifle).every(Boolean)).toBe(true);
  });
});

describe('the own shadow\'s layer stays out of the headless and graphics-free graphs (LATER 2271\'s fold)', () => {
  /** The value imports of a module (`import type` erased), as `test/simBoundary.test.ts` reads them. */
  const valueImports = (source: string): string[] =>
    [...source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^'";]*?\s*from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);

  it('the shared sim\'s drops know no shadow: drops.ts names neither the layer nor its modules', () => {
    expect(src('drops.ts')).not.toMatch(/charShadow|shadowLayer|SHADOW_LAYER|unmarkCasters/);
  });

  it('the layer and its two traversals live in shadowLayer.ts, which imports nothing (no three.js, no TSL)', () => {
    expect(valueImports(src('shadowLayer.ts'))).toEqual([]);
    expect(src('shadowLayer.ts')).not.toMatch(/\bfrom\s+['"]/);
    expect(src('shadowLayer.ts')).toMatch(/\nexport const SHADOW_LAYER = 7;\n/);
  });

  it('sights.ts reaches the layer through shadowLayer.ts alone, never charShadow.ts (the firearm, reticle and HUD cores import it)', () => {
    const imports = valueImports(src('sights.ts'));
    expect(imports).toContain('./shadowLayer');
    expect(imports).not.toContain('./charShadow');
  });

  it('charShadow.ts holds no second definition: its layer is shadowLayer.ts\'s', () => {
    expect(src('charShadow.ts')).not.toMatch(/const SHADOW_LAYER\b/);
    expect(src('charShadow.ts')).toMatch(/from '\.\/shadowLayer'/);
  });
});
