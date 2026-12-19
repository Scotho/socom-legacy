import { describe, expect, it } from 'vitest';
import type { Diagnostic } from '@s2u/creator-contracts';
import { ASSET_CODES, readAssetDefinition, type AssetDefinition } from '../../src/packs/content/assets';
import { CONTENT_MATERIAL_ADAPTATION, propModelPolys } from '../../src/packs/content/collision';
import { importedPropDefinition } from '../../src/forge/projectAssets';
import { bakeModelImport, defaultModelImport, unbakeModelImport } from '../../src/forge/modelImport';
import { glbSummary } from '../../src/forge/geometry/glbGeometry';
import { REF, solidJson } from '../packs/contentFixtures';
import { quadGlb } from './glbFixture';

/**
 * A prop's surface (the Forge's owner (crispy, OT.R112), 2026-12-17: "when I walk over it I want it to have a specific
 * material sound"): a solid prop's hull faces take one `m_material` (`../../src/forge/hull` `materialTable`), as each face
 * of a disc map's hull carries its own; none named, material 0 (`CONTENT_MATERIAL_ADAPTATION`) as before.
 */
const ok = (r: AssetDefinition | Diagnostic[]): AssetDefinition => { if (Array.isArray(r)) throw new Error(r.map((d) => d.code).join()); return r; };
const codes = (r: AssetDefinition | Diagnostic[]): string[] => (Array.isArray(r) ? r.map((d) => d.code) : []);

describe('a prop\'s surface material', () => {
  it('is read from a solid definition, and every hull face takes it', () => {
    const def = ok(readAssetDefinition(solidJson({}, { material: 5 }), REF));
    expect(def.collision.intent === 'convex' && def.collision.material).toBe(5);
    expect(propModelPolys(def).every((p) => p.material === 5)).toBe(true);
  });
  it('is material 0 where none is named, as before', () => {
    const def = ok(readAssetDefinition(solidJson(), REF));
    expect(propModelPolys(def).every((p) => p.material === CONTENT_MATERIAL_ADAPTATION)).toBe(true);
  });
  it('refuses a material that is not a byte\'s whole number', () => {
    for (const material of [-1, 1.5, 256, '3']) expect(codes(readAssetDefinition(solidJson({}, { material }), REF))).toEqual([ASSET_CODES.collisionIntent]);
  });
  it('is written by the import\'s definition only when chosen, and read back', () => {
    const b = { min: [0, 0, 0], max: [1, 1, 1] };
    const withIt = JSON.parse(importedPropDefinition('crate', b, true, null, 7)) as { collision: Record<string, unknown> };
    expect(withIt.collision['material']).toBe(7);
    const without = JSON.parse(importedPropDefinition('crate', b, true, null, null)) as { collision: Record<string, unknown> };
    expect('material' in without.collision).toBe(false);
  });
  it('is kept in a prop\'s import record, so Re-import shows it', () => {
    const raw = quadGlb({}, undefined, { pos: [0, 0, 0, 1, 0, 0, 1, 1, 1, 0, 1, 1], idx: [0, 1, 2, 0, 2, 3] });
    const s = { ...defaultModelImport('crate.glb', 'prop'), surface: 9 };
    const baked = bakeModelImport(raw, s, glbSummary(raw).bounds);
    expect(baked).not.toBe(raw);
    expect(unbakeModelImport(baked).settings.surface).toBe(9);
  });
});
