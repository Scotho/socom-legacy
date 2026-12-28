import { createInterface } from 'node:readline';
import { FsAssetSource } from '@s2u/archive/node';
import { MatchServer, roomRoundOverrides } from '../../match/src/server';
import { probeLiftOf } from '../src/sim';

/**
 * PV-10b (the player's-view lane; product track: a test instrument with no original, never shipped; nothing of the game's
 * rules changes): the match server `./playersView.spec.ts` plays on -- the room `packages/central/src/main.ts` builds for
 * that spec's run (MP2, classic by default, its idle kick at `IDLE_KICK_MS`'s default 240 s, `ROUND_SECONDS` through
 * `roomRoundOverrides`, the rates reset each second as `main.ts` does), run as its own process (as `./escortHarness`,
 * `./sceneRoundHarness` and `./hostageHarness` run theirs), with a line protocol on stdin for the two writes a page cannot
 * make on a served match (its devmode teleport is refused there, `../src/main.ts` `teleport`):
 *
 *   - `put`: a seat stood at a point -- `Walker.place` at the floor's height plus `probeLiftOf('stand')`, as `Room.spawn`
 *     lifts (`./replayViewerMatch.ts` :27-30 and :363, "the one write the room does not make"; `./sceneRoundHarness` `put`). The room
 *     then holds him there and tells his page, which follows it (`desertGloryRound.spec.ts` :112 polls the page's feet).
 *   - `kill`: a seat killed by the room's own development kill (`Room.devKill`: its `kill` with the seat as its own killer,
 *     a suicide; another test). Every death rule after it is the room's.
 *
 *   SOCOM_DISC     the directory holding RUN/   required
 *   PORT           the port to bind on 127.0.0.1 required (the spec's own, the lane's 5350-5359)
 *   MAP            the map's stem               MP2
 *   ROUND_SECONDS  the round's length           the room's own default
 *
 *   {"op":"room"}                     -> { re, tick, phase, players: [{ id, team, alive, feet }] }
 *   {"op":"put","id":N,"at":[x,y,z]}  -> { re, ok }      (y the floor's height; false: no seat, or no floor there)
 *   {"op":"kill","id":N}              -> { re, ok }      (false: no such seat, or not alive)
 */
const disc = process.env['SOCOM_DISC'], port = Number(process.env['PORT']), map = (process.env['MAP'] || 'MP2').toUpperCase();
if (!disc || !(port > 0)) {
  console.error(JSON.stringify({ level: 'fatal', msg: 'SOCOM_DISC and PORT are required' }));
  process.exit(2);
}
const log = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
const server = new MatchServer({
  source: new FsAssetSource(disc), port, host: '127.0.0.1', maps: [map], log, rules: 'classic',
  room: { idleKickMs: 240_000, ...roomRoundOverrides({ ROUND_SECONDS: process.env['ROUND_SECONDS'], MAX_ROUNDS: process.env['MAX_ROUNDS'] }) },
});
setInterval(() => server.resetRates(), 1000).unref();
await server.start();
log({ level: 'info', msg: 'harness ready', port, map, harness: 'playersView' });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const room = (): any => server.loadedRoom(`${map}/classic`);
const answer = (line: string): Record<string, unknown> => {
  let req: { op?: string; id?: number; at?: [number, number, number] };
  try { req = JSON.parse(line) as typeof req; } catch { return { re: null, error: 'not JSON' }; }
  const r = room();
  if (!r) return { re: req.op ?? null, error: 'no room' };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const seat = (): any => [...r.players.values()].find((x) => x.id === req.id);
  switch (req.op) {
    case 'room':
      return {
        re: 'room', tick: r.tick, phase: r.state?.phase ?? null,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        players: [...r.players.values()].map((p: any) => {
          const s = p.sim.walker.state;
          return { id: p.id, team: p.team, alive: p.alive, feet: [s.x, s.y, s.z] };
        }),
      };
    case 'put': {
      const p = seat();
      if (!p || !req.at) return { re: 'put', ok: false };
      return { re: 'put', ok: p.sim.walker.place(req.at[0], req.at[1] + probeLiftOf('stand'), req.at[2]) === true };
    }
    case 'kill':
      return { re: 'kill', ok: typeof req.id === 'number' && r.devKill(req.id) === true };
    default:
      return { re: req.op ?? null, error: 'unknown op' };
  }
};
createInterface({ input: process.stdin }).on('line', (line) => { process.stdout.write(`${JSON.stringify(answer(line))}\n`); });
