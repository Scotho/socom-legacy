import { describe, expect, it } from 'vitest';
import * as central from '../../central/src/tickets';
import { FORGE_TOKEN_TYP, NOT_LOGGED_IN, NO_SEAT_IN_THAT_GAME, parsePublicKeys, verifyForgeToken } from '../src/ticket';

/**
 * SA-7i P2 (the server split, SA.R14; FG.R20, FG.R21, OT.R55; product track, an adaptation): the **forge token** -- a
 * seat in a forge lobby placed on a host, signed by central (`tickets.ts` `signForgeToken`) once its registry's gates
 * pass (the password's admission, the bars, a guest bound to its lobby), checked offline by the host's forge process
 * (`ticket.ts` `verifyForgeToken`): the game token's envelope and keys under its own type `s2u-forge`, bound to the
 * lobby's host and game. Its `acct` is the seat's account -- an OT.R55 guest's negative id too (FG-28's guests sit in
 * the forge's lobbies, and only there); `watch` the seat's join; `lobbyHost` whether it seats the lobby's host (the
 * SEALs and the star, as the host ticket does in central's own lobbies). Refused `not logged in`: anything not good;
 * `no seat in that game`: a good token for another game, or for this game on another host.
 *
 * SA-7i P5 (the seat's call): `hostTicket` -- the seat proved the lobby's host by its host ticket (the creator's, until a
 * hand-on), seated as central seats a host-ticket hello (the SEALs and the star); `lobbyHost` -- the seat is the lobby's
 * host's account, for the star and the hand-on only, never a side (central's `hostAccount`); `canHost` -- central's
 * `mayHost` rule at the signing (the account hosts no lobby), which the host's driver reads for its successor.
 */

const ISS = 's2u-central';
const T0 = 1_760_000_000_000;
const HOST_A = 'A'.repeat(43);
const HOST_B = 'B'.repeat(43);

function rig() {
  const keys = central.TicketKeys.open(central.memoryKeyStore(), T0, ISS);
  return { keys, set: parsePublicKeys(keys.publicKeys(T0)) };
}
const at = (host = HOST_A, game = 41) => ({ game, iss: ISS, host });
const seat = (over: Partial<central.ForgeTokenSeat> = {}): central.ForgeTokenSeat => ({
  host: HOST_A, game: 41, acct: 7, name: 'Kilo', watch: 0, lobbyHost: true, hostTicket: true, canHost: false, lockEpoch: 0, admitted: true, ...over,
});

describe('SA-7i P2: the forge token, central\'s and the match server\'s', () => {
  it('the type is central\'s, pinned equal; its life the game token\'s', () => {
    expect(FORGE_TOKEN_TYP).toBe(central.FORGE_TOKEN_TYP);
    expect(central.FORGE_TOKEN_TYP).toBe('s2u-forge');
    expect(central.FORGE_TOKEN_LIFETIME_ADAPTATION).toBe(central.GAME_TOKEN_LIFETIME_PLACEHOLDER);
  });

  it('an account\'s and an OT.R55 guest\'s (a negative id) read back whole', () => {
    const { keys, set } = rig();
    expect(verifyForgeToken(keys.signForgeToken(seat(), T0), set, T0, at())).toEqual({
      v: 1, iss: ISS, host: HOST_A, game: 41, acct: 7, name: 'Kilo', watch: 0, lobbyHost: true, hostTicket: true, canHost: false, lockEpoch: 0, admitted: true,
      iat: T0, exp: T0 + central.FORGE_TOKEN_LIFETIME_ADAPTATION,
    });
    expect(verifyForgeToken(keys.signForgeToken(seat({ acct: -3, name: 'Guest-1', watch: 1, lobbyHost: false, hostTicket: false, canHost: true, lockEpoch: 2 }), T0), set, T0, at()))
      .toMatchObject({ acct: -3, name: 'Guest-1', watch: 1, lobbyHost: false, hostTicket: false, canHost: true, lockEpoch: 2 });
  });

  it('another game, or this game on another host: no seat in that game', () => {
    const { keys, set } = rig();
    const token = keys.signForgeToken(seat(), T0);
    expect(verifyForgeToken(token, set, T0, at(HOST_A, 42))).toEqual({ refused: NO_SEAT_IN_THAT_GAME });
    expect(verifyForgeToken(token, set, T0, at(HOST_B))).toEqual({ refused: NO_SEAT_IN_THAT_GAME });
  });

  it('a game token, a room token, another issuer, a tamper, an expiry: not logged in -- and a forge token is no game\'s or room\'s', async () => {
    const { keys, set } = rig();
    const game = keys.sign({ game: 41, host: HOST_A, acct: 7, name: 'Kilo', join: 0, flags: 0 }, T0);
    expect(verifyForgeToken(game, set, T0, at())).toEqual({ refused: NOT_LOGGED_IN });
    const room = keys.signRoomToken({ room: 'MP2/classic', host: HOST_A, name: 'Kilo', acct: 7 }, T0);
    expect(verifyForgeToken(room, set, T0, at())).toEqual({ refused: NOT_LOGGED_IN });
    const token = keys.signForgeToken(seat(), T0);
    expect(verifyForgeToken(token, set, T0, { ...at(), iss: 'another' })).toEqual({ refused: NOT_LOGGED_IN });
    const [h, c] = token.split('.');
    expect(verifyForgeToken(`${h}.${c}.${'A'.repeat(86)}`, set, T0, at())).toEqual({ refused: NOT_LOGGED_IN });
    expect(verifyForgeToken(token, set, T0 + central.FORGE_TOKEN_LIFETIME_ADAPTATION + 10_000, at())).toEqual({ refused: NOT_LOGGED_IN });
    const { verifyToken, verifyRoomToken } = await import('../src/ticket');
    expect(verifyToken(token, set, T0, { game: 41, iss: ISS, host: HOST_A })).toEqual({ refused: NOT_LOGGED_IN });
    expect(verifyRoomToken(token, set, T0, { room: 'MP2/classic', iss: ISS, host: HOST_A })).toEqual({ refused: NOT_LOGGED_IN });
  });

  it('central signs no forge token the match server would refuse: a bad host or game, account 0, an empty or long name, a bad join', () => {
    const { keys } = rig();
    expect(() => keys.signForgeToken(seat({ host: 'short' }), T0)).toThrow(/host/);
    expect(() => keys.signForgeToken(seat({ game: 0 }), T0)).toThrow(/game/);
    expect(() => keys.signForgeToken(seat({ acct: 0 }), T0)).toThrow(/acct/);
    expect(() => keys.signForgeToken(seat({ acct: 1.5 }), T0)).toThrow(/acct/);
    expect(() => keys.signForgeToken(seat({ name: '' }), T0)).toThrow(/name/);
    expect(() => keys.signForgeToken(seat({ name: 'x'.repeat(65) }), T0)).toThrow(/name/);
    expect(() => keys.signForgeToken(seat({ watch: 2 as 0 }), T0)).toThrow(/watch/);
    expect(() => keys.signForgeToken(seat({ hostTicket: 1 as unknown as boolean }), T0)).toThrow(/hostTicket/);
    expect(() => keys.signForgeToken(seat({ canHost: 'yes' as unknown as boolean }), T0)).toThrow(/canHost/);
    expect(() => keys.signForgeToken(seat({ lockEpoch: -1 }), T0)).toThrow(/lockEpoch/);
    expect(() => keys.signForgeToken(seat({ admitted: 1 as unknown as boolean }), T0)).toThrow(/admitted/);   // the re-check's F4   // the last re-check: the lock's epoch at the signing
  });
});
