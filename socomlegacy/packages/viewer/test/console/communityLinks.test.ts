import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/**
 * The community links (the Discord invite, the GitHub repository) stand alone: the public copy of the game leaves the
 * account and sign-in code out, and the links must survive without it. So their module imports nothing at all.
 */
it('communityLinks.ts imports nothing', () => {
  const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/console/communityLinks.ts'), 'utf8');
  const imported = [...source.matchAll(/\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);
  expect(imported).toEqual([]);
});
