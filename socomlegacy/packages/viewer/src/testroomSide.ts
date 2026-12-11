import type { Side } from '@s2u/scene';
import { matchSide } from './matchCore';
import type { Team } from './net/protocol';

/**
 * TESTROOM-SIDE (the owner's request: "include this side as an option in test room ... as a dev affordance"; product
 * track): a dev affordance and a browser adaptation with no original -- the test room's `?side=terrorist` (or
 * `?side=seal`) starts its player on that side, with that side's body, character type and kit. Absent or anything else
 * (case-sensitive): a SEAL, as the test room has always started. Read once, by the test room alone (`./main`); the front
 * end (`./matchMount`), the forge (its own Play settings' Spawn as) and the lobby's games never read it.
 *
 * Offline only. The page's own room (`./net/loopback` `LoopbackMatch`) seats its one player through the room's existing
 * `RoomOptions.soloSide` option (the forge's NPC seats use it the same way); the free walk with no room reads the side
 * here. A server room seats a player on a side of its own choosing (protocol 9's hello names a type for each side, never
 * a side), so with Online set the parameter changes nothing: seating there would need a new hello field and the room's
 * reading of it, a protocol change this affordance does not make. The free walk (`&nomatch`) stands at the side's own
 * opening stand (`./matchCore` `standOf`), or on an authored map its first side-1 on-floor slot (`freeWalkSpawn`).
 */
export const TESTROOM_SIDE_ADAPTATION = 'a test-room dev affordance (browser adaptation): ?side= picks the offline player\'s side' as const;

/** The address key. */
export const TESTROOM_SIDE_PARAM = 'side';

/** The page's player's seat in its own room (`./net/loopback`'s SOLO_ID; `./forge/npcs` `PLAYER_SEAT`). */
const SOLO_SEAT = 1;

/** The address's side for the test room: `terrorist` or `seal` as written; absent or anything else a SEAL. */
export function testroomSide(search: string): Side {
  const value = new URLSearchParams(search).get(TESTROOM_SIDE_PARAM);
  return value === 'terrorist' ? 'terrorist' : 'seal';
}

/**
 * The page's side now: with a room page, the room's (`./matchCore` `matchSide`, unchanged); with none, the asked side
 * offline, a SEAL online (Online set: before the room page exists and between rooms the asked side is never read).
 */
export function testroomOfflineSide(net: { client: { team: Team | null } } | null, asked: Side, online: boolean): Side {
  return net ? matchSide(net) : testroomMapSide(online, asked);
}

/** The side a map load stands the body and kit on before any room says: a SEAL while a server room is the target. */
export function testroomMapSide(online: boolean, asked: Side): Side {
  return online ? 'seal' : asked;
}

/**
 * The page's own room's `soloSide`: the page's seat on the asked side, any other seat the room's own default. `./main`
 * passes it only for a Terrorist, so a SEAL's room is made with no option, as before.
 */
export function testroomSoloSide(asked: Side): (id: number) => Team | undefined {
  return (id) => (id === SOLO_SEAT ? asked : undefined);
}
