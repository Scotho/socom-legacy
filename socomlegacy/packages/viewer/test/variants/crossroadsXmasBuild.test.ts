// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Rollup } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';
import { crossroadsXmasPlugin, isCrossroadsXmasFile, pageCrossroadsXmas } from '../../crossroadsXmasBuild';
import { assetManifestUrls } from '../../pwaFiles';
import { crossroadsXmasBuild } from '../../../match/src/crossroadsXmasBundle';

/**
 * OT.R251, a build adaptation: the files module (`src/variants/crossroadsXmasFiles.ts`) built for real, in a page and in
 * one of its workers, with the pair bundled or not. Synthetic bytes: the build never sees the map itself.
 */
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const here = fileURLToPath(new URL('../..', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'xmas-build-'));
const dir = join(root, 'MP72-xmas');
mkdirSync(dir);
const geometry = Buffer.from('synthetic geometry bytes');
const layout = Buffer.from(JSON.stringify({ geometry: `geometry:${sha(geometry)}` }) + '\n');
writeFileSync(join(dir, 'layout.json'), layout);
writeFileSync(join(dir, 'geometry.slge'), geometry);
// #1148's spawn-room poster: optional, under the pair's rules (item 8).
const poster = Buffer.from('synthetic poster bytes');
writeFileSync(join(dir, 'frostroads.png'), poster);
// A retained live revision's pair, kept beside the current one for its recordings.
const oldGeometry = Buffer.from('synthetic retained geometry');
const oldLayout = Buffer.from(JSON.stringify({ geometry: `geometry:${sha(oldGeometry)}` }) + '\n');
const old = join(dir, 'revisions', sha(oldLayout));
mkdirSync(old, { recursive: true });
writeFileSync(join(old, 'layout.json'), oldLayout);
writeFileSync(join(old, 'geometry.slge'), oldGeometry);
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

/** The page's own module, a worker importing it, both through the plugin; the output's files. */
async function built(bundled: boolean) {
  const decision = pageCrossroadsXmas('serve', () => crossroadsXmasBuild(bundled, dir, sha(layout)), [sha(oldLayout)]);
  const entry = join(root, `entry-${String(bundled)}.ts`), worker = join(root, `worker-${String(bundled)}.ts`);
  const files = join(here, 'src/variants/crossroadsXmasFiles.ts').replace(/\\/g, '/');
  writeFileSync(worker, `import { crossroadsXmasFiles } from '${files}';\nself.postMessage(Object.keys(crossroadsXmasFiles));\n`);
  writeFileSync(entry, `import { crossroadsXmasFiles } from '${files}';\nimport W from './worker-${String(bundled)}.ts?worker';\nexport const both = [crossroadsXmasFiles, W];\n`);
  const out = await build({
    configFile: false, logLevel: 'silent', root,
    plugins: [crossroadsXmasPlugin(decision)], worker: { format: 'es', plugins: () => [crossroadsXmasPlugin(decision)] },
    build: { write: false, assetsInlineLimit: 0, rollupOptions: { input: entry }, minify: false },
  }) as Rollup.RollupOutput;
  return { decision, output: out.output };
}

describe('a page build carries the fan map\'s pair only when bundled, never precached (OT.R251)', () => {
  it('not bundled: neither file, and no reference to either, in the page or its worker', async () => {
    const { output } = await built(false);
    const text = output.map((o) => (o.type === 'chunk' ? o.code : Buffer.from(o.source).toString('latin1'))).join('\n');
    expect(output.filter((o) => o.type === 'asset' && /\.(slge|json)$/.test(o.fileName))).toEqual([]);
    expect(text).not.toMatch(/MP72-xmas|geometry\.slge|layout\.json|frostroads\.png|revisions|synthetic geometry|synthetic poster|synthetic retained/);
  }, 60_000);

  it('bundled: both files, the poster and the retained pair, byte-identical, and none in the precache list', async () => {
    const { decision, output } = await built(true);
    const assets = output.filter((o): o is Rollup.OutputAsset => o.type === 'asset');
    const pair = assets.filter((a) => isCrossroadsXmasFile(decision, a.source));
    expect(pair.map((a) => [layout, geometry, poster, oldLayout, oldGeometry].findIndex((b) => Buffer.from(a.source).equals(b))).sort()).toEqual([0, 1, 2, 3, 4]);
    const listed = assetManifestUrls(output.map((o) => o.fileName), '/', (name) => pair.some((a) => a.fileName === name));
    expect(listed.length).toBeGreaterThan(0);
    for (const a of pair) expect(listed).not.toContain(`/${a.fileName}`);
    // Lazy: each retained file's address is all a small module of its own holds, and that module is only ever reached by a
    // dynamic import from the table. (A worker's chunks come out of the page's build as assets.)
    const kept = pair.filter((a) => [oldLayout, oldGeometry].some((b) => Buffer.from(a.source).equals(b)));
    expect(kept).toHaveLength(2);
    const code = output.filter((o) => o.fileName.endsWith('.js'))
      .map((o) => ({ name: o.fileName.split('/').at(-1)!, text: o.type === 'chunk' ? o.code : Buffer.from(o.source).toString('utf8') }));
    for (const a of kept) {
      const naming = code.filter((c) => c.text.includes(a.fileName));
      expect(naming.length).toBeGreaterThan(0);
      for (const n of naming) {
        expect(n.text.length).toBeLessThan(200);
        const users = code.filter((c) => c.text.includes(n.name));
        expect(users.length).toBeGreaterThan(0);
        for (const u of users) expect(u.text.split(n.name).length).toBe(u.text.split(`() => import("./${n.name}")`).length);
      }
    }
  }, 60_000);

  it('a retained pair missing, partial or changed fails the build; a source with no pair asks for none', () => {
    const page = (revision: string, bundled = true) => pageCrossroadsXmas('serve', () => crossroadsXmasBuild(bundled, dir, sha(layout)), [revision]);
    expect(() => page('0'.repeat(64))).toThrow(/retained revision 0+ is missing/);
    expect(page('0'.repeat(64), false).retained).toEqual([]);
    const broken = join(dir, 'revisions', '1'.repeat(64));
    mkdirSync(broken);
    writeFileSync(join(broken, 'layout.json'), oldLayout);
    expect(() => page('1'.repeat(64))).toThrow(/geometry\.slge is missing/);
    writeFileSync(join(broken, 'geometry.slge'), oldGeometry);
    expect(() => page('1'.repeat(64))).toThrow(/not the pinned revision/);
  });
});
