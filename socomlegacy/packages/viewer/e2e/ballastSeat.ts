import { WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '../src/net/protocol';

/** A ballast seat: its side, as the room's `welcome` gave it, and its leave. */
export type BallastSeat = { team: string | null; leave: () => Promise<void> };

/**
 * JOIN_TIE_SIDE_ADAPTATION (`net/lobby.ts` `placeJoiner`: a joiner to the smaller side, a tie -- 0/0 included -- to the
 * Terrorists). A spec written for the original's seating (research 91 section 7, `assignTeam`) tips the count with
 * these seats before its pages join. A ballast seat is a bare socket's hello to the spec's own room on MP2
 * (`weaponExchangeOriginal.spec.ts` `companion`'s, a test seat with no page): seated by the room's own rule, its side
 * read from the room's `welcome`; `leave` closes it with 1000 (the page's own leave, never parked: `Room.leave`
 * `mayPark`) and waits for the close. A map room's seat has no SWITCH TEAMS (`switchTeams` is a game lobby's:
 * `match/src/game.ts`), so the join order and these seats are the lever. A test seat: not the game's behaviour.
 *
 * `opened` collects the socket, for the spec to terminate after its test if one is still open. `welcomeMs` bounds the
 * wait for the welcome: a spec whose ballast starts the 10 s launch countdown keeps it under that, so a slow seat fails
 * here by name rather than as a strange round.
 */
export async function ballastSeat(port: number, name: string, opened: WebSocket[], welcomeMs: number): Promise<BallastSeat> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  opened.push(socket);
  const seconds = welcomeMs / 1000;
  const team = await new Promise<string | null>((ok, fail) => {
    const timer = setTimeout(() => fail(new Error(`${name}: no welcome from the room in ${seconds} s`)), welcomeMs);
    socket.once('error', (e) => { clearTimeout(timer); fail(e); });
    socket.once('open', () => socket.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name, map: 'MP2', rules: 'classic' })));
    socket.on('message', (data) => {
      try {
        const ev = JSON.parse(String(data)) as { type?: string; team?: string | null };
        if (ev.type === 'welcome') { clearTimeout(timer); ok(ev.team ?? null); }
      } catch { /* a binary snapshot */ }
    });
  });
  const leave = (): Promise<void> => new Promise<void>((ok) => {
    if (socket.readyState === WebSocket.CLOSED) { ok(); return; }
    socket.once('close', () => ok());
    socket.close(1000);
  });
  return { team, leave };
}
