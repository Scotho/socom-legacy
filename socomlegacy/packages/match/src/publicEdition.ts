import type { MatchEdition } from './edition';

/**
 * PSYNC-3 (product track, a service adaptation with no original): the edition of a match process people run themselves, and
 * the only place its answers are written. Every launch is a game, a round's result carries the round alone, an admit adds
 * nothing to its seat, nothing is recorded beside the replays, and the seasonal map is refused as it is on a host without
 * its files.
 */
const unavailable = (): Promise<never> => Promise.reject(new Error('Frostroads unavailable'));

export const PUBLIC_EDITION: MatchEdition = Object.freeze({
  name: 'public',
  otherLaunch: () => null,
  roundData: () => undefined,
  seasonalMap: Object.freeze({ ready: () => unavailable(), load: () => unavailable() }),
  seatExtension: () => null,
  observer: () => null,
});
