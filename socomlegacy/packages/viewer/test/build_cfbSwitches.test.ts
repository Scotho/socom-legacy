import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBuiltDist, VIEWER_DIST } from './builtDist';

/**
 * R555 / R564 (the CPU frame budget lane's switches): `s2u.cfb.bodymerge` (H8; since P-1b ON by default, the key turning
 * it OFF), `s2u.cfb.heldmerge` (XBOX-PERF piece 1, the held weapon's arm; ON by default, the key turning it OFF) and
 * `s2u.cfb.worldmerge` (XBOX-PERF piece 5, a single placement's runs of packets; ON by default, the key turning it OFF)
 * are a development build's alone. No player on a release build can turn any off by a storage key, an address
 * parameter or a console call.
 *
 * Holds, widened after the two reviews of cfa2cad81a (Codex P3-5, the fresh review's F5), again for the held arm and
 * for the level-of-detail pool (CFB H7, `lodPool.ts`):
 * (1) each switch is read once, in its own file, through the page's one storage door (`../src/pageStore.ts`
 *     `pageSettings`), behind a LITERAL `import.meta.env.DEV` (the form every `vite build` replaces with `false` and
 *     folds away);
 * (2) no other source file names any `s2u.cfb.` key -- only the switches' files and pageStore's key inventory;
 * (3) no setter (`setBodyMerge`, `setHeldMerge`, `setWorldMerge`, `setLodPool`) is imported by a source file (no page, hook or console path calls
 *     one; tests alone do);
 * (4) in a built bundle (when a build of this tree is present; skipped, and said, when not): no lane key appears at all, so
 *     no read of it survived the build. Nothing this edition's page loads keeps pageStore's key inventory in the bundle:
 *     each setting is read by its own module's key.
 */
const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, '../src');
const comment = (l: string): boolean => /^(\*|\/\*|\/\/)/.test(l.trim());
const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|tsx|mts)$/.test(f) ? [p] : [];
});
const SWITCHES = [
  { file: 'bodyMerge.ts', name: 'BODY_MERGE_SWITCH', setting: 's2u.cfb.bodymerge', setter: 'setBodyMerge' },
  { file: 'heldMerge.ts', name: 'HELD_MERGE_SWITCH', setting: 's2u.cfb.heldmerge', setter: 'setHeldMerge' },
  { file: 'worldMerge.ts', name: 'WORLD_MERGE_SWITCH', setting: 's2u.cfb.worldmerge', setter: 'setWorldMerge' },
  { file: 'lodPool.ts', name: 'LOD_POOL_SWITCH', setting: 's2u.cfb.lodpool', setter: 'setLodPool' },
] as const;

describe("R555: the lane's switches are a development build's alone", () => {
  for (const s of SWITCHES) {
    it(`${s.setting} is read once, in ${s.file}, through pageStore, behind a literal import.meta.env.DEV`, () => {
      const code = readFileSync(join(SRC, s.file), 'utf-8').split(/\r?\n/).filter((l) => !comment(l));
      expect(code.filter((l) => l.includes(`export const ${s.name} = '${s.setting}';`))).toHaveLength(1);
      const reads = code.filter((l) => l.includes(`pageSettings.get(${s.name})`));
      expect(reads).toHaveLength(1);
      expect(reads[0]!.trim().startsWith('if (import.meta.env.DEV) '), reads[0]).toBe(true);
      expect(code.some((l) => l.includes('localStorage'))).toBe(false);
    });
  }

  it('no other source file names an s2u.cfb. key, and nothing but tests imports either setter', () => {
    const files = sourceFiles(SRC);
    const naming = files.filter((f) => readFileSync(f, 'utf-8').includes('s2u.cfb.')).map((f) => relative(SRC, f).replace(/\\/g, '/')).sort();
    expect(naming).toEqual(['bodyMerge.ts', 'heldMerge.ts', 'lodPool.ts', 'pageStore.ts', 'worldMerge.ts']);
    for (const s of SWITCHES) {
      const setter = files.filter((f) => new RegExp(`\\b${s.setter}\\b`).test(readFileSync(f, 'utf-8'))).map((f) => relative(SRC, f).replace(/\\/g, '/'));
      expect(setter, s.setter).toEqual([s.file]);   // declared there, called from no other source file
    }
  });

  const dist = readBuiltDist(VIEWER_DIST);
  it.skipIf(!dist.built)(`no read of a lane key survives in the built bundle${dist.built ? '' : ' (no build of this tree: skipped)'}`, () => {
    for (const s of SWITCHES) expect(dist.js.split(s.setting).length - 1, s.setting).toBe(0);
  });
});
