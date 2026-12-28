import type { HostEdition } from './edition';

/** PSYNC-3 (product track, a service adaptation): the host people run themselves: the public match process, which has no seasonal map, and nothing beside the games. */
export const PUBLIC_HOST: HostEdition = Object.freeze({ name: 'public', match: '../../match/src/publicMain.ts', offersSeasonalMap: () => false, service: Object.freeze({ kind: 'local' }) });
