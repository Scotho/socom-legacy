import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { AssetSource } from '@s2u/archive';
import { PROTOCOL_VERSION } from '../../viewer/src/sim';
import { MatchServer } from '../src/server';

/**
 * A maps' hello under the server's rule for guests (`MatchServerOptions.guestSeats`; product track): false, one with no ticket
 * is refused, whatever name it types and however it asks; a ticket still seats its account. Absent or true: as before. The
 * room itself never loads here (no disc), so a hello that is let in ends with the load's own close, 1011.
 */
const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };
let server: MatchServer | null = null;
afterEach(async () => { await server?.stop(); server = null; });

async function hello(guestSeats: boolean | undefined, more: Record<string, unknown> = {}): Promise<{ code: number; reason: string }> {
  const s = new MatchServer({
    source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined, ...(guestSeats === undefined ? {} : { guestSeats }),
    games: { mapSeat: (ticket: string) => (ticket === 'good' ? { accountId: 7, name: 'Alfa', session: 's'.repeat(24), seated: () => undefined, left: () => undefined } : { refused: 'not logged in' }) } as never,
  });
  server = s;
  const port = await s.start();
  return new Promise((ok, no) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('error', no);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name: 'Typed', map: 'MP2', ...more })));
    ws.on('close', (code, reason) => ok({ code, reason: reason.toString() }));
  });
}

describe('a server that takes no guests', () => {
  it.each([['a typed name', {}], ['a watcher', { watch: true }], ['a session word', { session: 'x'.repeat(24) }], ['respawn rules', { rules: 'respawn' }]])('refuses a hello with no ticket: %s', async (_what, more) => {
    expect(await hello(false, more)).toEqual({ code: 4003, reason: 'these rooms are closed on this server' });
  });
  it('still seats an account by its ticket, and refuses one that does not hold', async () => {
    expect((await hello(false, { ticket: 'good' })).code).toBe(1011);
    await server!.stop();
    expect(await hello(false, { ticket: 'bad' })).toEqual({ code: 4003, reason: 'not logged in' });
  });
  it.each([[undefined], [true]])('with the rule %s a guest is let in as before', async (rule) => {
    expect((await hello(rule)).code).toBe(1011);
  });
});
