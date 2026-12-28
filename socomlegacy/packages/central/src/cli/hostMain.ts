import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Directory } from '../directory';
import { HOSTS_LOCK_WAIT_MS_ADAPTATION, hostFileStore } from '../hostStore';
import { HOSTS_FILE, releaseSwitchOf } from '../splitEnv';
import { hostsCli } from './hosts';

/**
 * SA-7c (the server split; SA-5's `host add | revoke | list`, given its entry): `node --import tsx
 * packages/central/src/main.ts host <sub> ...` runs here, before `main.ts` reads anything else -- no disc, no port -- over
 * DATA_DIR's validated list (`hosts.json`, `hostStore.ts`). SA-32: run it beside a running central, which polls the file
 * and applies each edit (`Directory.reload`); the two write it under one lock. Exit 0 done, 1 refused (the line says why;
 * a key's bytes are never repeated; the file held by another writer past the lock's wait), 2 no DATA_DIR.
 * **Product track, an adaptation.**
 */

export interface HostCliIo { out: (line: string) => void; err: (line: string) => void }

const CONSOLE: HostCliIo = { out: (l) => console.log(l), err: (l) => console.error(l) };

/** Runs `argv` (`['host', <sub>, ...]`) over `env.DATA_DIR`'s list; answers the exit code. */
export function hostMain(argv: readonly string[], env: { DATA_DIR?: string | undefined }, io: HostCliIo = CONSOLE, now: () => number = Date.now): number {
  const dataDir = env.DATA_DIR;
  if (!dataDir) { io.err('host: DATA_DIR is not set (the directory holding central\'s hosts.json)'); return 2; }
  mkdirSync(dataDir, { recursive: true });
  let dir: Directory;
  try {
    dir = new Directory(hostFileStore(join(dataDir, HOSTS_FILE), { lockWaitMs: HOSTS_LOCK_WAIT_MS_ADAPTATION }));   // SA-32 L1: the CLI waits
  } catch (e) {
    io.err(`host: ${e instanceof Error ? e.message : 'the hosts file did not open'}`);
    return 1;
  }
  const r = hostsCli(dir, argv, now(), { releaseSwitch: releaseSwitchOf(dataDir) });   // RELEASE-DRAIN's review F1
  for (const line of r.lines) (r.code === 0 ? io.out : io.err)(line);
  return r.code;
}
