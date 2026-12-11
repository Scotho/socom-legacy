// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveConfig } from 'vite';

/**
 * LATER 1615 (a build adaptation, product track; nothing the game does changes): the page build inlined the Day variants'
 * small files (`key.json`, `props-key.json`, `provenance.json`, `settings.json`, `textures.json`, each under Vite's
 * 4 KiB inline limit) as base64 data: URIs, one chunk each (`assets/<name>-*.js`), and their base64 tripped the
 * artifact leak check's opaque-secret rule (v0.4.32.2's five allow rows). The build now emits every file under
 * `src/variants/data/` as a named asset file, so the page fetches the same bytes from a URL; every other asset keeps
 * Vite's default (undefined from the function: its 4 KiB limit). The data is the owner's named exception (H490/H491,
 * OT.R155; OT.R158 for MP8 day), and which files a build emits is still `src/variants/profiles.ts`'s globs.
 */
const here = fileURLToPath(new URL('../..', import.meta.url));
const dataDir = join(here, 'src', 'variants', 'data');

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}

describe('the Day variant data is emitted as named files, never inlined (LATER 1615)', () => {
  it('the build\'s assetsInlineLimit refuses to inline every file under src/variants/data/ and leaves the rest at the default', async () => {
    const config = await resolveConfig({ configFile: join(here, 'vite.config.ts'), logLevel: 'silent' }, 'build');
    const limit = config.build.assetsInlineLimit;
    expect(typeof limit).toBe('function');
    const inline = limit as (file: string, content: Buffer) => boolean | undefined;
    const files = filesUnder(dataDir).filter((f) => !f.endsWith('.gitattributes'));
    expect(files.length).toBeGreaterThan(0);
    // the five small files that were inlined, in each accepted directory
    for (const d of ['MP5-day', 'MP8-day']) {
      for (const n of ['key.json', 'props-key.json', 'provenance.json', 'settings.json', 'textures.json']) {
        expect(files.map((f) => f.replace(/\\/g, '/')), `${d}/${n}`).toContainEqual(expect.stringMatching(new RegExp(`/${d}/${n.replace('.', '\\.')}$`)));
      }
    }
    // Vite hands the function the file's path, forward slashes on every host (normalizePath); the raw form too
    for (const f of files) {
      expect(inline(f.replace(/\\/g, '/'), readFileSync(f)), f).toBe(false);
      expect(inline(f, readFileSync(f)), f).toBe(false);
    }
    // anything else: undefined, Vite's own 4 KiB limit, as before
    expect(inline(join(here, 'src', 'assets', 'x.svg').replace(/\\/g, '/'), Buffer.from('<svg/>'))).toBeUndefined();
    expect(inline(join(here, 'src', 'variants', 'profiles.ts').replace(/\\/g, '/'), Buffer.from('x'))).toBeUndefined();
    expect(inline(join(here, 'src', 'variants', 'database', 'x.json').replace(/\\/g, '/'), Buffer.from('{}'))).toBeUndefined();
  });
});
