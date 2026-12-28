import { isDiscArchiveStem } from '@s2u/archive/discArchives';
import { playedMaps } from '../../match/src/server';
import { MAP_OFFER_SERVED } from '../../viewer/src/multiplayerMaps';
import type { Directory } from './directory';

/**
 * SA-7e (SA.R3, SA.R16) and SA-14 P1's review F2: **central's own listings with no local host**, built here so a test
 * builds them in process as `main.ts` does. The maps central's hosts play are the placeable hosts' union (the
 * directory's `mapsBody`, SA-14 P1) narrowed by `MAPS` exactly as the match server narrows its served set (`playedMaps`,
 * the same function; no mission table read here, so by number) -- for CREATE GAME's offer (`main.ts`'s `hostsPlayed`;
 * the served rule, on every start since LATER 66) and for `GET /maps` alike; `/rooms` is the placeable hosts' standing rooms. Read at each
 * call. A product-track adaptation: no original had a directory of hosts.
 */

/**
 * The maps the placeable hosts play, narrowed by `maps` (`MAPS`' allowlist; empty: all); none without a directory. CMV-0
 * (LATER 963): only the disc's archives (`isDiscArchiveStem`) -- a stem a host reports off the list is never offered.
 */
export function hostsPlayedMaps(directory: Pick<Directory, 'mapsBody'> | undefined, maps: readonly string[], now: number): string[] {
  const union = (JSON.parse(directory?.mapsBody(now) ?? '{"maps":[]}') as { maps: string[] }).maps.filter((m) => typeof m === 'string' && isDiscArchiveStem(m));
  return playedMaps(union, maps, new Map());
}

/**
 * `/rooms` and `/maps` from the directory: the match server's bodies' shapes over the placeable hosts, `/maps` always
 * with `offer: "served"` (LATER 66: the served rule on every start; the field kept for the pages that read it).
 * SA-7h S5: each `/rooms` entry here is a host-run standing room, marked `hosted: true` -- the page's sign that the room is
 * joined through the room pass (`./roomPass`), never central's `/ws`; a match server's own `/rooms` has no marker.
 */
export function hostListings(o: {
  directory: Pick<Directory, 'roomsBody' | 'mapsBody'>; maps: readonly string[]; now: () => number;
}): { rooms(): string; maps(): string } {
  return {
    rooms: () => JSON.stringify((JSON.parse(o.directory.roomsBody(o.now())) as object[]).map((r) => ({ ...r, hosted: true }))),
    maps: () => {
      const maps = hostsPlayedMaps(o.directory, o.maps, o.now());
      return JSON.stringify({ maps, offer: MAP_OFFER_SERVED });
    },
  };
}
