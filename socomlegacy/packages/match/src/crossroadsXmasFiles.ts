import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CROSSROADS_XMAS, eventAvailable } from '@s2u/archive/mapNames';

/**
 * OT.R251, a deploy adaptation: where a host holds the fan map's two files. In the host image the match entry and the
 * supervisor are single bundles in one directory, the pair staged beside them under `variants/` (`deploy/host/Dockerfile`,
 * `tools/variants/crossroadsXmasBundle.ts`); from source, the viewer's data directory.
 */
declare const __S2U_BUILT__: boolean | undefined;
export const CROSSROADS_XMAS_DIR: string = typeof __S2U_BUILT__ !== 'undefined' && __S2U_BUILT__
  ? './variants/' : '../../viewer/src/variants/data/';

/** The URL of one of the pair (`MP72-xmas/layout.json`), as this process finds it. */
export const crossroadsXmasFileUrl = (name: string): URL => new URL(CROSSROADS_XMAS_DIR + name, import.meta.url);

/** Whether both files are here. */
export function crossroadsXmasFilesHere(): boolean {
  return [CROSSROADS_XMAS.layout, CROSSROADS_XMAS.geometry].every((name) => existsSync(fileURLToPath(crossroadsXmasFileUrl(name))));
}

/** Whether this host offers the map: open and bundled (`eventAvailable`), and its files here. */
export function crossroadsXmasOffered(open: () => boolean = () => eventAvailable(), files: () => boolean = crossroadsXmasFilesHere): boolean {
  return open() && files();
}
