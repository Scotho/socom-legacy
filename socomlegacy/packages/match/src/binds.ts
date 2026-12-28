/**
 * SA-12c P0 (the server split; product track, an adaptation): what the match server's entries (`main.ts`,
 * `forgeProcess.ts`, `standing.ts`) and central's (`central/src/main.ts`) share, kept out of the entries themselves.
 * An entry starts itself when `import.meta.url` is `process.argv[1]`'s URL, and inside an esbuild bundle every module's
 * `import.meta.url` is the bundle's: an entry a bundle takes in would start there too. Declarations only -- nothing runs
 * at this module's import, and it imports nothing (`test/entryModules.test.ts` holds both).
 */

/** An adaptation: how long a match process waits for its `boot` before it gives up (exit 2). */
export const BOOT_WAIT_MS = 30_000;

/** SA-7c: the binds `TRUST_PROXY=1` is allowed on -- the loopback's, where only the host's door reaches the process. */
export const LOOPBACK_BINDS: readonly string[] = ['127.0.0.1', '::1'];
