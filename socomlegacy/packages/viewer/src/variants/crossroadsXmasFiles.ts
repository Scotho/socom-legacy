/**
 * OT.R251, a build adaptation: the one module that names the fan map's files for the page (its pair, and the spawn
 * rooms' poster of #1148, optional). A build whose
 * `CROSSROADS_XMAS_BUNDLED` is false, or whose source holds no pair, loads an empty table here in its place
 * (`../../crossroadsXmasBuild.ts`), so neither file nor a reference to one is emitted. Each stays lazy: fetched only when
 * the map is loaded, never precached (`../../pwaPlugin.ts`). A retained revision's two files (`./crossroadsXmasRetained`)
 * are named beside them, each fetched only when a recording made on it is opened.
 */
export const crossroadsXmasFiles: Record<string, () => Promise<string>> = import.meta.glob<string>([
  './data/MP72-xmas/layout.json', './data/MP72-xmas/geometry.slge', './data/MP72-xmas/frostroads.png',
  './data/MP72-xmas/revisions/*/layout.json', './data/MP72-xmas/revisions/*/geometry.slge',
], { query: '?url', import: 'default' });
