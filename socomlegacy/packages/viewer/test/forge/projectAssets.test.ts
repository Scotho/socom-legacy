import { describe, expect, it } from 'vitest';
import { contentAssetKey, isProjectPackRef, parseLayout, projectContentRef, PROJECT_PACK_REF, type PackRef } from '@s2u/creator-contracts';
import { buildForgeMap } from '../../src/forge/build/compile';
import { worldGlb } from '../../src/forge/build/glb';
import { floorAiMaps, withGroundHeights } from '../../src/forge/floorAi';
import { floorGround } from '../../src/forge/ground';
import { floorMesh } from '../../src/forge/matchMap';
import { IMPORT_HULL_THIN_METRES_ADAPTATION, importedPropDefinition, projectAssetKey, projectAssets, projectRefOfKey, propIdOfFile, withProjectAssets, withProjectPack } from '../../src/forge/projectAssets';
import type { ForgeLayout } from '../../src/forge/rulesAuthoring';
import { readAssetDefinition } from '../../src/packs/content/assets';
import { NO_CONTENT_SOURCE } from '../../src/forge/page';

/**
 * Phase 3 of "Forge: custom map projects and builds" (a browser adaptation, no original): a project's own props, read
 * from its `props/` folder and answered for the reserved reference while it is open -- never a pack -- and copied into
 * the built map's pack only by the build, its pieces then naming that pack. No disc read.
 */

const FLOOR = 8000;
const MPU = 0.1;
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
const MODEL = worldGlb([floorMesh(40)], MPU);   // any GLB: the page's own writer's
const crate = (): { path: string; bytes: Uint8Array }[] => [
  { path: 'props/crate.json', bytes: utf8(importedPropDefinition('crate', { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] })) },
  { path: 'props/crate.glb', bytes: MODEL },
];

describe('a project\'s own props', () => {
  it('reads a definition with no source, its model\'s digest taken from the bytes', async () => {
    const a = await projectAssets(crate());
    expect(a.diagnostics).toEqual([]);
    expect(a.ids).toEqual(['crate']);
    const def = a.asset('crate')!;
    expect(isProjectPackRef(def.ref.pack)).toBe(true);
    expect(def.visual.member).toBe('props/crate.glb');
    expect(def.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(def.collision.intent).toBe('convex');
  });

  it('writes an imported model\'s definition the pack reader takes (its box hull outward)', () => {
    const solid = readAssetDefinition({ ...JSON.parse(importedPropDefinition('box', { min: [0, 0, 0], max: [2, 1, 3] })), source: { member: 'props/box.glb', sha256: '0'.repeat(64) } }, projectContentRef('box'));
    expect(Array.isArray(solid)).toBe(false);
    expect(propIdOfFile('My Crate (v2).glb')).toBe('My_Crate_v2');
  });

  // The Forge's owner (crispy, OT.R112), 2026-12-17 ("Add thin box"): a flat model (a fence panel, a sign) is solid by a
  // box its thin side widened to IMPORT_HULL_THIN_METRES_ADAPTATION about its plane, never quietly visual only.
  it('gives a flat model a thin box hull about its plane, its surface kept; its bounds as drawn', () => {
    const def = JSON.parse(importedPropDefinition('fence', { min: [-1, 0, 0], max: [1, 1.5, 0] }, true, null, 7)) as {
      collision: { intent: string; material?: number; hulls: { vertices: number[][] }[] }; boundsMetres: { min: number[]; max: number[] };
    };
    expect(def.collision.intent).toBe('convex');
    expect(def.collision.material).toBe(7);
    const zs = def.collision.hulls[0]!.vertices.map((v) => v[2]!);
    expect(Math.min(...zs)).toBeCloseTo(-IMPORT_HULL_THIN_METRES_ADAPTATION / 2);
    expect(Math.max(...zs)).toBeCloseTo(IMPORT_HULL_THIN_METRES_ADAPTATION / 2);
    expect(def.boundsMetres).toEqual({ min: [-1, 0, 0], max: [1, 1.5, 0] });
    const read = readAssetDefinition({ ...def, source: { member: 'props/fence.glb', sha256: '0'.repeat(64) } }, projectContentRef('fence'));
    expect(Array.isArray(read)).toBe(false);
    const floor = JSON.parse(importedPropDefinition('decal', { min: [0, 0, 0], max: [2, 0, 3] })) as { collision: { hulls: { vertices: number[][] }[] } };
    const ys = floor.collision.hulls[0]!.vertices.map((v) => v[1]!);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(IMPORT_HULL_THIN_METRES_ADAPTATION);
    expect((JSON.parse(importedPropDefinition('off', { min: [-1, 0, 0], max: [1, 1.5, 0] }, false)) as { collision: { intent: string } }).collision.intent).toBe('none');
  });

  it('answers the reserved reference from the open project, every other through the page\'s source', async () => {
    let open: Awaited<ReturnType<typeof projectAssets>> | null = await projectAssets(crate());
    const source = withProjectAssets(NO_CONTENT_SOURCE, () => open);
    expect(source.asset(projectContentRef('crate'))?.ref.assetId).toBe('crate');
    expect(source.member(PROJECT_PACK_REF, 'props/crate.glb')).toEqual(MODEL);
    const other: PackRef = { id: 'someone.pack', version: '1.0.0', hash: 'a'.repeat(64) };
    expect(source.asset({ kind: 'pack', pack: other, assetId: 'crate' })).toBeNull();
    expect(withProjectPack([other], open).some(isProjectPackRef)).toBe(true);
    open = null;
    expect(source.asset(projectContentRef('crate'))).toBeNull();
    expect(withProjectPack([other], open).some(isProjectPackRef)).toBe(false);
  });

  it('reads a project prop\'s key back to its reference, and nothing else', () => {
    expect(projectRefOfKey(projectAssetKey('crate'))).toEqual(projectContentRef('crate'));
    expect(projectRefOfKey('MP2:crate')).toBeNull();
    expect(projectRefOfKey(contentAssetKey({ kind: 'pack', pack: { id: 'someone.pack', version: '1.0.0', hash: 'a'.repeat(64) }, assetId: 'crate' }))).toBeNull();
  });
});

describe('the build of a project with its own props', () => {
  const layout = (): ForgeLayout => {
    const content = projectContentRef('crate');
    return parseLayout(JSON.stringify({
      forge: 1, base: { kind: 'blank', library: 'MP2' }, name: 'Prop Yard',
      pieces: [{ asset: contentAssetKey(content), content, m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 10, 1] }],
      spawns: [{ team: 'A', p: [-100, 0, 0], yaw: 0 }, { team: 'B', p: [100, 0, 0], yaw: 3.14 }],
    })) as ForgeLayout;
  };
  const input = async (withProps: boolean) => {
    const ground = floorGround(FLOOR);
    return { layout: layout(), world: [floorMesh(FLOOR)], ground, ai: withGroundHeights(floorAiMaps(FLOOR), ground), metresPerUnit: MPU, project: withProps ? await projectAssets(crate()) : null };
  };

  it('copies a placed prop into the built pack and points its piece there: the bundle needs nothing the project held', async () => {
    const r = await buildForgeMap(await input(true));
    if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
    const paths = r.files.map((f) => f.path);
    expect(paths).toContain('packs/0/assets/crate.json');
    expect(paths).toContain('packs/0/assets/crate.glb');
    const member = JSON.parse(new TextDecoder().decode(r.files.find((f) => f.path === 'packs/0/assets/crate.json')!.bytes)) as { visual: { member: string } };
    expect(member.visual.member).toBe('assets/crate.glb');
    expect(r.record.requires).toEqual([r.pack]);
    expect(JSON.stringify(r.record)).not.toContain('"id":"project"');
  });

  it('refuses a placed project prop the open project does not define, by name', async () => {
    const r = await buildForgeMap(await input(false));
    expect(r.ok).toBe(false);
    expect(r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toEqual(['build.PROJECT_ASSET_MISSING']);
  });
});
