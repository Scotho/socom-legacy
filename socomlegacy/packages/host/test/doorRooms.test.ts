import { afterEach, describe, expect, it } from 'vitest';
import { DOOR_SOCKETS_A_GAME, doorEnv, startDoor, type Door, type DoorOptions } from '../src/door';
import { D9_SOCKETS_TOTAL_PLACEHOLDER } from '../../match/src/limits';
import { attempt, rawValues, startStubMatch, type StubMatch } from './helpers/stubMatch';

/**
 * SA-7h (the server split, SA.R14; product track, an adaptation): **the door's room path** -- `/r/<MAP>/<rules>`, a
 * standing room's socket spliced to that room's process at its `/ws`, under every rule a game's socket is: the bucket,
 * the page's Origin, the host-wide caps, the one `X-Forwarded-For`. Only `MP<n>/classic` is a room path; a room the
 * supervisor has not routed, or one ended, is 404. The door's total counts the standing rooms beside the games
 * (`DOOR_SOCKETS_A_GAME` each). Over the loopback, port 0, real `ws` clients; every server here is the test's own.
 */

const doors: Door[] = [];
const stubs: StubMatch[] = [];
afterEach(async () => {
  for (const d of doors.splice(0)) await d.stop();
  for (const s of stubs.splice(0)) await s.stop();
});

const door = async (o: Partial<DoorOptions> = {}): Promise<Door> => {
  const d = await startDoor({ port: 0, host: '127.0.0.1', log: () => undefined, fronts: [], ...o });
  doors.push(d);
  return d;
};
const stub = async (name: string): Promise<StubMatch> => {
  const s = await startStubMatch(name);
  stubs.push(s);
  return s;
};
const url = (d: Door, path: string): string => `ws://127.0.0.1:${d.port}${path}`;

describe('SA-7h: the door routes /r/<MAP>/<rules> to its standing room\'s process', () => {
  it('a routed room\'s socket reaches its process at the match server\'s /ws, its client address written once', async () => {
    const s = await stub('mp2');
    const d = await door();
    d.routeRoom('MP2/classic', s.port);
    expect(await attempt(url(d, '/r/MP2/classic'))).toMatchObject({ kind: 'open', first: 'hello mp2' });
    expect(s.upgrades.map((u) => u.url)).toEqual(['/ws']);
    expect(rawValues(s.upgrades[0]!.rawHeaders, 'x-forwarded-for')).toEqual(['127.0.0.1']);
    expect(d.stats()).toMatchObject({ rooms: 1, sockets: 1 });
  });

  it('a room not routed, one ended, or no room path at all: 404; a game\'s path is untouched', async () => {
    const s = await stub('mp2');
    const g = await stub('game');
    const d = await door();
    d.routeRoom('MP2/classic', s.port);
    d.route(7, g.port);
    expect(await attempt(url(d, '/r/MP6/classic'))).toEqual({ kind: 'refused', status: 404 });
    for (const path of ['/r/MP2/respawn', '/r/mp2/classic', '/r/MP2', '/r/MP2/classic/x', '/r/MP123/classic']) {
      expect(await attempt(url(d, path)), path).toEqual({ kind: 'refused', status: 404 });
    }
    expect(await attempt(url(d, '/g/7'))).toMatchObject({ kind: 'open', first: 'hello game' });
    d.roomEnded('MP2/classic');
    expect(await attempt(url(d, '/r/MP2/classic'))).toEqual({ kind: 'refused', status: 404 });
    expect(() => d.routeRoom('MP2/respawn', s.port)).toThrow(/room/);
  });

  it('the page\'s Origin: central\'s list holds at the room path as at a game\'s (403)', async () => {
    const s = await stub('mp2');
    const d = await door({ allowedOrigins: ['https://socom2legacy.com'] });
    d.routeRoom('MP2/classic', s.port);
    expect(await attempt(url(d, '/r/MP2/classic'), { origin: 'https://socom2legacy.com' })).toMatchObject({ kind: 'open' });
    expect(await attempt(url(d, '/r/MP2/classic'), { origin: 'https://evil.example' })).toEqual({ kind: 'refused', status: 403 });
  });

  it('the host-wide caps count a room\'s sockets with the games\' (per address, 503)', async () => {
    const s = await stub('mp2');
    const g = await stub('game');
    const d = await door({ limits: { socketsPerAddress: 1 } });
    d.routeRoom('MP2/classic', s.port);
    d.route(7, g.port);
    const first = await attempt(url(d, '/r/MP2/classic'));
    expect(first).toMatchObject({ kind: 'open' });
    expect(await attempt(url(d, '/g/7'))).toEqual({ kind: 'refused', status: 503 });
    expect(await attempt(url(d, '/r/MP2/classic'))).toEqual({ kind: 'refused', status: 503 });
  });

  it('doorEnv: the total counts STANDING_MAPS\'s rooms beside HOST_CAP\'s games; a bad STANDING_MAPS names it', () => {
    expect(doorEnv({ HOST_CAP: '2', STANDING_MAPS: 'MP2/classic,MP6/classic' }).limits.socketsTotal).toBe(Math.min(D9_SOCKETS_TOTAL_PLACEHOLDER, DOOR_SOCKETS_A_GAME * 4));
    expect(doorEnv({ HOST_CAP: '2' }).limits.socketsTotal).toBe(Math.min(D9_SOCKETS_TOTAL_PLACEHOLDER, DOOR_SOCKETS_A_GAME * 2));
    expect(() => doorEnv({ HOST_CAP: '2', STANDING_MAPS: 'MP2' })).toThrow(/STANDING_MAPS/);
  });
});
