import { describe, expect, it } from 'vitest';
import { DOWN_TYPES, PIPE_VERSION, UP_TYPES, parseDown, parseUp } from '../src/pipe';

/**
 * SA-7h (the server split, SA.R14; product track, an adaptation): the pipe's **standing room** messages, version 4 --
 * down `bootStanding` (the room's key, the key document, the issuer) and `roomRefused` (central refused an account's hold
 * there); up `standingReady`, `standing` (the room as the host reports it), `roomHeld` and `roomReleased` (the room's
 * seats, held by its key, SA.R18). A room key is `MP<n>/classic`; anything else, and any malformed field, reads null.
 */

const v = (m: Record<string, unknown>): Record<string, unknown> => ({ v: PIPE_VERSION, ...m });
const ROOM = 'MP2/classic';
const HOST = 'A'.repeat(43);

describe('SA-7h: the pipe carries the standing rooms (version 4)', () => {
  it('is version 4, and lists the new types', () => {
    expect(PIPE_VERSION).toBe(4);
    for (const t of ['bootStanding', 'roomRefused', 'origins']) expect(DOWN_TYPES).toContain(t);
    for (const t of ['standingReady', 'standing', 'roomHeld', 'roomReleased']) expect(UP_TYPES).toContain(t);
  });

  it('down: bootStanding and roomRefused read; a bad room key, a missing field or another version do not', () => {
    expect(parseDown(v({ t: 'bootStanding', room: ROOM, host: HOST, keys: { keys: [] }, iss: 's2u-central' }))).toEqual({ t: 'bootStanding', room: ROOM, host: HOST, keys: { keys: [] }, iss: 's2u-central' });
    // the review's F2: the room's host id, its token's `host`; F3: central's origins at each welcome
    for (const host of [undefined, '', 'short', 'A'.repeat(44)]) expect(parseDown(v({ t: 'bootStanding', room: ROOM, host, keys: {}, iss: 'i' })), String(host)).toBeNull();
    expect(parseDown(v({ t: 'origins', origins: ['https://site.test'] }))).toEqual({ t: 'origins', origins: ['https://site.test'] });
    expect(parseDown(v({ t: 'origins', origins: 'https://site.test' }))).toBeNull();
    expect(parseDown(v({ t: 'origins', origins: [7] }))).toBeNull();
    expect(parseDown(v({ t: 'roomRefused', room: ROOM, account: 7, reason: 'held elsewhere' }))).toEqual({ t: 'roomRefused', room: ROOM, account: 7, reason: 'held elsewhere' });
    for (const room of ['MP2', 'MP2/respawn', 'mp2/classic', 'MP123/classic', '../x', 7]) {
      expect(parseDown(v({ t: 'bootStanding', room, host: HOST, keys: {}, iss: 'i' })), String(room)).toBeNull();
    }
    expect(parseDown(v({ t: 'bootStanding', room: ROOM, host: HOST, iss: 'i' }))).toBeNull();
    expect(parseDown(v({ t: 'roomRefused', room: ROOM, account: 0, reason: 'x' }))).toBeNull();
    expect(parseDown({ v: 3, t: 'bootStanding', room: ROOM, host: HOST, keys: {}, iss: 'i' })).toBeNull();
  });

  it('up: standingReady, standing, roomHeld and roomReleased read; malformed ones do not', () => {
    expect(parseUp(v({ t: 'standingReady', room: ROOM, port: 40001 }))).toEqual({ t: 'standingReady', room: ROOM, port: 40001 });
    const room = { room: ROOM, map: 'MP2', rules: 'classic', round: 2, players: 3, spectators: 1, seats: [7, 9] };
    expect(parseUp(v({ t: 'standing', room }))).toEqual({ t: 'standing', room });
    expect(parseUp(v({ t: 'roomHeld', room: ROOM, account: 7 }))).toEqual({ t: 'roomHeld', room: ROOM, account: 7 });
    expect(parseUp(v({ t: 'roomReleased', room: ROOM, account: 7, left: true }))).toEqual({ t: 'roomReleased', room: ROOM, account: 7, left: true });
    expect(parseUp(v({ t: 'standingReady', room: ROOM, port: 70000 }))).toBeNull();
    expect(parseUp(v({ t: 'standing', room: { ...room, map: 'MP6' } }))).toBeNull();   // the map is the key's
    expect(parseUp(v({ t: 'standing', room: { ...room, seats: [-1] } }))).toBeNull();  // a guest holds no seat
    expect(parseUp(v({ t: 'roomHeld', room: 'MP2', account: 7 }))).toBeNull();
    expect(parseUp(v({ t: 'roomReleased', room: ROOM, account: 7 }))).toBeNull();
  });
});
