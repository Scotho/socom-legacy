import { describe, expect, it } from 'vitest';
import * as central from '../../central/src/tickets';
import { NOT_LOGGED_IN, ROOM_TOKEN_TYP, parsePublicKeys, verifyRoomToken } from '../src/ticket';

/**
 * SA-7h (the server split, SA.R14; product track, an adaptation): the **room token** -- a standing room's seat, signed by
 * central (`tickets.ts` `signRoomToken`) and checked offline here (`verifyRoomToken`), the game token's envelope and keys
 * under its own type, bound to the room's **host** (the review's F2, as the replay grant is: the standing process checks
 * it against its own host id). An account's names its `acct`; a typed-name guest's has none. Refused `not logged in`:
 * anything not good -- another type (a game token, a replay grant), another issuer, a bad signature, an expired one;
 * refused `no seat in that room`: a good token for another room, or for the same room on another host.
 */

const ISS = 's2u-central';
const T0 = 1_760_000_000_000;
const ROOM = 'MP2/classic';
const HOST_A = 'A'.repeat(43);
const HOST_B = 'B'.repeat(43);

function rig() {
  const keys = central.TicketKeys.open(central.memoryKeyStore(), T0, ISS);
  return { keys, set: parsePublicKeys(keys.publicKeys(T0)) };
}
const at = (host = HOST_A, room = ROOM) => ({ room, iss: ISS, host });

describe('SA-7h: the room token, central\'s and the match server\'s', () => {
  it('the type is central\'s, pinned equal', () => {
    expect(ROOM_TOKEN_TYP).toBe(central.ROOM_TOKEN_TYP);
    expect(central.ROOM_TOKEN_TYP).toBe('s2u-room');
    expect(central.ROOM_TOKEN_LIFETIME_ADAPTATION).toBe(central.GAME_TOKEN_LIFETIME_PLACEHOLDER);
  });

  it('an account\'s token reads with its host, account and name; a guest\'s with its host and name and no account', () => {
    const { keys, set } = rig();
    expect(verifyRoomToken(keys.signRoomToken({ room: ROOM, host: HOST_A, name: 'Alfa', acct: 7 }, T0), set, T0, at()))
      .toEqual({ v: 1, iss: ISS, host: HOST_A, room: ROOM, name: 'Alfa', acct: 7, iat: T0, exp: T0 + central.ROOM_TOKEN_LIFETIME_ADAPTATION });
    expect(verifyRoomToken(keys.signRoomToken({ room: ROOM, host: HOST_A, name: 'typed name' }, T0), set, T0, at()))
      .toEqual({ v: 1, iss: ISS, host: HOST_A, room: ROOM, name: 'typed name', iat: T0, exp: T0 + central.ROOM_TOKEN_LIFETIME_ADAPTATION });
  });

  it('the review\'s F2: a token for host A\'s room is no seat at host B\'s same room', () => {
    const { keys, set } = rig();
    const token = keys.signRoomToken({ room: ROOM, host: HOST_A, name: 'Alfa', acct: 7 }, T0);
    expect(verifyRoomToken(token, set, T0, at(HOST_B))).toEqual({ refused: 'no seat in that room' });
  });

  it('another room: no seat in that room; a game token, a replay grant, another issuer, a tamper, an expiry: not logged in', () => {
    const { keys, set } = rig();
    const token = keys.signRoomToken({ room: ROOM, host: HOST_A, name: 'Alfa', acct: 7 }, T0);
    expect(verifyRoomToken(token, set, T0, at(HOST_A, 'MP6/classic'))).toEqual({ refused: 'no seat in that room' });
    const game = keys.sign({ game: 5, host: HOST_A, acct: 7, name: 'Alfa', join: 0, flags: 0 }, T0);
    expect(verifyRoomToken(game, set, T0, at())).toEqual({ refused: NOT_LOGGED_IN });
    const grant = keys.signReplayGrant({ host: HOST_A, rid: '0123456789abcdef', acct: 7 }, T0);
    expect(verifyRoomToken(grant, set, T0, at())).toEqual({ refused: NOT_LOGGED_IN });
    expect(verifyRoomToken(token, set, T0, { ...at(), iss: 'another' })).toEqual({ refused: NOT_LOGGED_IN });
    const [h, c] = token.split('.');
    expect(verifyRoomToken(`${h}.${c}.${'A'.repeat(86)}`, set, T0, at())).toEqual({ refused: NOT_LOGGED_IN });
    expect(verifyRoomToken(token, set, T0 + central.ROOM_TOKEN_LIFETIME_ADAPTATION + 10_000, at())).toEqual({ refused: NOT_LOGGED_IN });
    expect(verifyRoomToken(undefined, set, T0, at())).toEqual({ refused: NOT_LOGGED_IN });
  });

  it('central signs no room token the match server would refuse: a bad room or host, an empty or long name, a bad account', () => {
    const { keys } = rig();
    for (const room of ['MP2', 'MP2/respawn', 'MP2/classic/x']) expect(() => keys.signRoomToken({ room, host: HOST_A, name: 'A' }, T0), room).toThrow(/room/);
    for (const host of ['', 'short', 'A'.repeat(44)]) expect(() => keys.signRoomToken({ room: ROOM, host, name: 'A' }, T0), host).toThrow(/host/);
    expect(() => keys.signRoomToken({ room: ROOM, host: HOST_A, name: '' }, T0)).toThrow(/name/);
    expect(() => keys.signRoomToken({ room: ROOM, host: HOST_A, name: 'x'.repeat(central.ROOM_TOKEN_NAME_MAX + 1) }, T0)).toThrow(/name/);
    expect(() => keys.signRoomToken({ room: ROOM, host: HOST_A, name: 'A', acct: -3 }, T0)).toThrow(/acct/);
  });
});
