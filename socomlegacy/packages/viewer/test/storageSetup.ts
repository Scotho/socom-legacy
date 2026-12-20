/**
 * The window's storage in a jsdom test file, whatever Node's own is.
 *
 * Node 25 and later define a global `localStorage` and `sessionStorage` (Web Storage) of their own: without
 * `--localstorage-file` each is `undefined`, and it stands over jsdom's -- vitest's jsdom environment leaves a global
 * Node already holds as it is. A test file under `// @vitest-environment jsdom` then reads `localStorage` as undefined
 * and every storage call throws ("Cannot read properties of undefined (reading 'clear')"). Here jsdom's own storage
 * is put back for such a file; a node-environment file is left as it is. A test harness matter, nothing of the game's.
 */
const dom = (globalThis as { jsdom?: { window: Window } }).jsdom;
if (dom) {
  for (const key of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true, enumerable: true });
  }
}
