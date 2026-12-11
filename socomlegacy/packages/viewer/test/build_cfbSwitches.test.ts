import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBuiltDist, VIEWER_DIST } from './builtDist';

/**
 * R555 / R564 (the CPU frame budget lane's switch): `s2u.cfb.bodymerge` (H8) is a development build's alone. No player on
 * a release build can turn it on by a storage key, an address parameter or a console call.
 *
 * Holds, widened after the two reviews of cfa2cad81a (Codex P3-5, the fresh review's F5):
 * (1) the switch is read once, through the page's one storage door (`../src/pageStore.ts` `pageSettings`), behind a
 *     LITERAL `import.meta.env.DEV` (the form every `vite build` replaces with `false` and folds away);
 * (2) no other source file names any `s2u.cfb.` key -- only `bodyMerge.ts` and pageStore's key inventory;
 * (3) the setter `setBodyMerge` is imported by tests alone (no page, hook or console path calls it);
 * (4) in a built bundle (when a build of this tree is present; skipped, and said, when not): the key inventory survived
 *     (next's `s2u.xbtest.noHostages` entry is in it), and the lane key appears exactly once -- that entry -- so no read
 *     of it survived the build.
 */
const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, '../src');
const comment = (l: string): boolean => /^(\*|\/\*|\/\/)/.test(l.trim());
const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|tsx|mts)$/.test(f) ? [p] : [];
});

describe("R555: the lane's switch is a development build's alone", () => {
  it('the switch is read once, through pageStore, behind a literal import.meta.env.DEV', () => {
    const code = readFileSync(join(SRC, 'bodyMerge.ts'), 'utf-8').split(/\r?\n/).filter((l) => !comment(l));
    expect(code.filter((l) => l.includes("export const BODY_MERGE_SWITCH = 's2u.cfb.bodymerge';"))).toHaveLength(1);
    const reads = code.filter((l) => l.includes('pageSettings.get(BODY_MERGE_SWITCH)'));
    expect(reads).toHaveLength(1);
    expect(reads[0]!.trim().startsWith('if (import.meta.env.DEV) '), reads[0]).toBe(true);
    expect(code.some((l) => l.includes('localStorage'))).toBe(false);
  });

  it('no other source file names an s2u.cfb. key, and nothing but tests imports the setter', () => {
    const files = sourceFiles(SRC);
    const naming = files.filter((f) => readFileSync(f, 'utf-8').includes('s2u.cfb.')).map((f) => relative(SRC, f).replace(/\\/g, '/')).sort();
    expect(naming).toEqual(['bodyMerge.ts', 'pageStore.ts']);
    const setter = files.filter((f) => /\bsetBodyMerge\b/.test(readFileSync(f, 'utf-8'))).map((f) => relative(SRC, f).replace(/\\/g, '/'));
    expect(setter).toEqual(['bodyMerge.ts']);   // declared there, called from no other source file
  });

  const dist = readBuiltDist(VIEWER_DIST);
  it.skipIf(!dist.built)(`no read of the lane key survives in the built bundle${dist.built ? '' : ' (no build of this tree: skipped)'}`, () => {
    expect(dist.js.includes('s2u.xbtest.noHostages'), 'the key inventory survived the build').toBe(true);
    expect(dist.js.split('s2u.cfb.bodymerge').length - 1).toBe(1);
  });
});
