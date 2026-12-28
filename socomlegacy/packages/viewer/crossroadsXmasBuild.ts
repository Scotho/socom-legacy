import { join } from 'node:path';
import type { Plugin } from 'vite';
import { CROSSROADS_XMAS } from '@s2u/archive/mapNames';
import { CROSSROADS_XMAS_FILES, CROSSROADS_XMAS_POSTER, crossroadsXmasBuild, readCrossroadsXmasBundle, type CrossroadsXmasBuild, type CrossroadsXmasPair } from '../match/src/crossroadsXmasBundle';
import { CROSSROADS_XMAS_RETAINED } from './src/variants/crossroadsXmasRetained';

/**
 * A build adaptation, OT.R251: whether this page carries the fan map's two files. `src/variants/crossroadsXmasFiles.ts`
 * is the one module that names them. A build without the pair gets an empty table in its place, so neither the files nor
 * a reference to them is emitted. Both the page and its workers load that module, so the plugin runs in both
 * (`vite.config.ts` `plugins` and `worker.plugins`). `__S2U_XMAS_FILES__` tells the page's offer (`@s2u/archive`
 * `eventAvailable`) whether the files are here: a source without them never lists the map.
 */
const FILES_MODULE = /\/src\/variants\/crossroadsXmasFiles\.ts$/;

/** A page build's pairs: the host's decision, and beside it the retained revisions', which a page alone carries. */
export interface PageCrossroadsXmas extends CrossroadsXmasBuild { retained?: readonly CrossroadsXmasPair[] }

/**
 * The retained pairs beside the current one (`src/variants/crossroadsXmasRetained.ts`), each under the pair's own check:
 * its layout hashes to its revision and names its geometry. None where the page carries no pair; a missing one throws, for
 * a page without it would refuse the recordings the list promises.
 */
export function retainedCrossroadsXmas(pair: CrossroadsXmasPair | null, revisions: readonly string[] = CROSSROADS_XMAS_RETAINED): CrossroadsXmasPair[] {
  return !pair ? [] : revisions.map((revision) => {
    const kept = readCrossroadsXmasBundle(join(pair.dir, 'revisions', revision), revision);
    if (!kept) throw new Error(`${CROSSROADS_XMAS.id}: the retained revision ${revision} is missing`);
    return kept;
  });
}

/** The page build's decision, made once a build. Throws on a partial or a wrong pair, which fails the build. */
export function pageCrossroadsXmas(command: 'build' | 'serve', build: () => CrossroadsXmasBuild = crossroadsXmasBuild, revisions?: readonly string[]): PageCrossroadsXmas {
  const b = build();
  const retained = retainedCrossroadsXmas(b.pair, revisions);
  if (command === 'build') console.log(b.said + (retained.length ? `; ${retained.length} retained for recordings` : ''));
  return { ...b, retained };
}

export function crossroadsXmasPlugin(build: PageCrossroadsXmas): Plugin {
  return {
    name: 's2u-crossroads-xmas',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      if (!FILES_MODULE.test(id.replace(/\\/g, '/'))) return null;
      if (!build.pair) return 'export const crossroadsXmasFiles = {};\n';
      // The files the check read, from the directory it read them in: what is emitted is what was checked.
      const { dir } = build.pair;
      const url = (name: string) => JSON.stringify(`${dir.replace(/\\/g, '/')}/${name}?url`);
      const kept = (build.retained ?? []).flatMap((p) => CROSSROADS_XMAS_FILES.map((name) => `${p.dir.replace(/\\/g, '/').slice(dir.length + 1)}/${name}`));
      const names = [...CROSSROADS_XMAS_FILES, ...(build.pair.poster ? [CROSSROADS_XMAS_POSTER] : []), ...kept];
      return `export const crossroadsXmasFiles = {\n${names.map((name) =>
        `  ${JSON.stringify(`./data/${CROSSROADS_XMAS.id}/${name}`)}: () => import(${url(name)}).then((m) => m.default),`).join('\n')}\n};\n`;
    },
  };
}

/** Whether an emitted file is one of the pair's or a retained pair's, by its bytes: the map is fetched when it is loaded, never precached. */
export function isCrossroadsXmasFile(build: PageCrossroadsXmas, source: string | Uint8Array): boolean {
  if (!build.pair) return false;
  const bytes = Buffer.from(source as Uint8Array);
  return [build.pair, ...(build.retained ?? [])].some((p) => bytes.equals(p.layout) || bytes.equals(p.geometry) || (p.poster !== null && bytes.equals(p.poster)));
}
