import { pathToFileURL } from 'node:url';
import { runMatchProcess } from './matchProcess';
import { PUBLIC_EDITION } from './publicEdition';

/**
 * PSYNC-3 (product track, a service adaptation): the entry of a match process people run themselves, forked by the host's
 * `publicMain.ts`. The same process as ours (`matchProcess.ts`, whose header lists its environment) with the public
 * edition's parts; it imports nothing of the hosted ones, by any route (`test/publicEdition.test.ts`).
 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void runMatchProcess(PUBLIC_EDITION);
