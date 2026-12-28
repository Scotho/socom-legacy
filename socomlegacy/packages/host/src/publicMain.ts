import { pathToFileURL } from 'node:url';
import { startHost } from './hostMain';
import { PUBLIC_HOST } from './publicEdition';

/**
 * PSYNC-3 (product track, a service adaptation): the entry of a host people run themselves: the commands and the supervisor
 * of ours (`hostMain.ts`, whose header lists them and their environment) with the public edition's parts. It imports nothing
 * of the hosted ones, by any route (`test/publicMain.test.ts`).
 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void startHost(PUBLIC_HOST);
