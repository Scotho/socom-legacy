import { readFileSync } from 'node:fs';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contentAssetKey, type ContentRef } from '@s2u/creator-contracts';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { floorGround, layoutGround, type ContentMiss } from '../../viewer/src/forge/ground';
import type { Layout } from '../../viewer/src/forge/layout';
import { readAssetDefinition, type AssetDefinition } from '../../viewer/src/packs/content/assets';
import { propMatrix } from '../../viewer/src/packs/content/collision';
import { REF, solidJson } from '../../viewer/test/packs/contentFixtures';
import { composeForgeSimMap, FORGE_FLOOR_SIZE } from '../src/forgeSimMap';

/**
 * FCW-09 (product track; a browser/server adaptation with no original): the plan's "viewer/server hull equality". The
 * server's room map (`composeForgeSimMap`) and the page's walk (`layoutGround` over the forge's floor) take a pack piece
 * through the one provider (`viewer/src/packs/content/collision.ts` `contentPieceHull` -> `propHull`), so the room's hull
 * for a content piece is the page's, polygon for polygon. The blank base reads its library archive off the committed
 * test fixture (MP72), which only lends the server its base parse: the floor and the pieces are the forge's own.
 */

const MP72 = fixture('RUN/MP72.ZDB');
const read = async (stem: string): Promise<Uint8Array> => {
  const bytes = fixture(`RUN/${stem}.ZDB`);
  if (!bytes) throw new Error(`no ${stem}`);
  return bytes;
};
const parsed = readAssetDefinition(solidJson(), REF);
if (Array.isArray(parsed)) throw new Error(parsed.map((d) => d.code).join(', '));
const SOLID: AssetDefinition = parsed;
const resolve = (ref: ContentRef): AssetDefinition | null => (ref.assetId === 'crate' ? SOLID : null);
const piece = (assetId: string, at: [number, number, number], yaw: number) => {
  const content: ContentRef = { ...REF, assetId };
  return { asset: contentAssetKey(content), m: propMatrix(at, yaw), content };
};
const layout: Layout = {
  forge: 1, base: { kind: 'blank', library: 'MP72' },
  pieces: [piece('crate', [100, 0, -40], Math.PI / 2), piece('barrel', [0, 0, 0], 0), piece('crate', [-300, 12, 80], -0.7)],
  spawns: [{ team: 'A', p: [0, 0, 300], yaw: 0 }, { team: 'B', p: [0, 0, -300], yaw: Math.PI }],
};

describe.skipIf(!MP72)(`FCW-09: the server's hull for a pack piece is the page's${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('the room\'s ground equals the page\'s layoutGround over the same layout, through the same resolver', async () => {
    const { map, missing } = await composeForgeSimMap(layout, read, null, resolve);
    const pageMissing: ContentMiss[] = [];
    const page = layoutGround(floorGround(FORGE_FLOOR_SIZE),
      layout.pieces.map((p, i) => ({ owner: `forge/piece_${i}`, content: p.content!, m: p.m })), resolve, pageMissing);
    expect(Array.from(map.ground.points)).toEqual(Array.from(page.points));
    expect(Array.from(map.ground.fields)).toEqual(Array.from(page.fields));
    expect(map.ground.owners).toEqual(page.owners);
    expect(map.ground.owners.map((o) => o.path)).toEqual(['forge_floor', 'forge/piece_0', 'forge/piece_2']);
    // The unresolved pack piece: no hull on either side, counted in the server's missing channel, said in its notes.
    expect(missing).toBe(1);
    expect(pageMissing.map((m) => [m.owner, m.reason])).toEqual([['forge/piece_1', 'unresolved']]);
    expect(map.notes).toContain('forge: 1 pack piece(s) not available');
    expect(map.notes.some((n) => n.includes('not on this disc'))).toBe(false);
  });

  it('with no resolver (the online room) every pack piece is missing and nothing of it is solid', async () => {
    const { map, missing } = await composeForgeSimMap(layout, read);
    expect(missing).toBe(3);
    expect(map.ground.owners.map((o) => o.path)).toEqual(['forge_floor']);
    expect(map.notes).toContain('forge: 3 pack piece(s) not available');
  });
});

describe('S3b item 7: the match package declares the creator contracts it imports', () => {
  it('package.json and the root lock\'s socomlegacy/packages/match entry name @s2u/creator-contracts, as the viewer\'s do', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(resolvePath(here, '../package.json'), 'utf8')) as { dependencies: Record<string, string> };
    const lock = JSON.parse(readFileSync(resolvePath(here, '../../../../package-lock.json'), 'utf8')) as { packages: Record<string, { dependencies?: Record<string, string> }> };
    expect(pkg.dependencies['@s2u/creator-contracts']).toBe('*');
    expect(lock.packages['socomlegacy/packages/match']?.dependencies?.['@s2u/creator-contracts']).toBe('*');
    expect(lock.packages['socomlegacy/packages/viewer']?.dependencies?.['@s2u/creator-contracts']).toBe('*');
  });
});
