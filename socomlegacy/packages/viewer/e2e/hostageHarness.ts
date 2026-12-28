import { createInterface } from 'node:readline';
import { FsAssetSource } from '@s2u/archive/node';
import { MatchServer } from '../../match/src/server';
import { probeLiftOf, Walker } from '../src/mover';

/**
 * HX-OBEY (research 239 s9.3): the match server `hostageOrder.spec.ts` plays on, run as its own process
 * (`node --import tsx packages/viewer/e2e/hostageHarness.ts`, as the other specs run `packages/central/src/main.ts`), with
 * a line protocol on stdin for what the spec may not do through a page: read the room's truth (each hostage's AI state,
 * leader and unit; each player's seat; the drops tally) and stand a player where the round would not (the room is the
 * authority: `Walker.place` on its own mover, which the page then snaps to). One JSON request a line, one JSON answer a
 * line (`re` the request's `op`), in order.
 *
 *   SOCOM_DISC   the directory holding RUN/ (the fixtures)   required
 *   PORT         the port to bind on 127.0.0.1               required (the spec's own: never the developer's)
 *
 *   {"op":"room"}                      -> { re, tick, players: [{ id, team, alive, feet }], hostages: [{ id, at, yaw, alive, ai, leader, unit }] }
 *   {"op":"place","id":N,"at":[x,y,z]} -> { re, ok }
 *   {"op":"drops"}                     -> { re, drops }            (`Room.takeDrops`: the tally since the last read)
 *   {"op":"arrange","id":N,"candidates":[[x,y,z],...]}
 *                                      -> { re, ok, victim, placed } | { re, ok: false, error }
 *
 * `arrange` (WM-HANDSON-SPECS, `handsonActionOrder.spec.ts`; a browser-test adaptation, test infrastructure only: no page
 * or room behaviour changes, reachable only by this op): the living seat of the other side respawned at the first of
 * `candidates` whose feet the production mover places (`Walker.place` from the feet + `probeLiftOf('stand')`, as
 * `Room.spawn` places them) and killed by seat N through the room's own spawn and kill -- `./victoryServer.ts`'s arrange
 * (:44-58), with the spot the spec's (in front of N, beside a hostage) instead of behind: the corpse the room offers the
 * victory dance at, and its weapons laid at its feet by the room's classic death (`worldDrops.death`). A placement that
 * differs from the checked one fails before the kill.
 */

const disc = process.env['SOCOM_DISC'], port = Number(process.env['PORT']);
if (!disc || !(port > 0)) {
  console.error(JSON.stringify({ level: 'fatal', msg: 'SOCOM_DISC and PORT are required' }));
  process.exit(2);
}
const log = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
const server = new MatchServer({ source: new FsAssetSource(disc), port, host: '127.0.0.1', maps: ['MP6'], room: { launchCountdownS: 0 }, log });
await server.start();
// SEAT_OWED's cure (2026-11-16): the production server's per-second rate windows (central main.ts, match main.ts; as
// victoryServer.ts) -- `MatchServer` never schedules `resetRates` itself, so without this every page was rate-closed (4005)
// at its 321st command frame, its side emptied and the round abandoned. Cleared at the stdin's end: no timer left behind.
const rateWindows = setInterval(() => server.resetRates(), 1000);
rateWindows.unref();
log({ level: 'info', msg: 'harness ready', port, harness: 'hostageOrder' });   // after the server's own "listening" line

const room = () => server.loadedRoom('MP6/classic');
const answer = (line: string): Record<string, unknown> => {
  let req: { op?: string; id?: number; at?: [number, number, number]; candidates?: [number, number, number][] };
  try { req = JSON.parse(line) as typeof req; } catch { return { re: null, error: 'not JSON' }; }
  const r = room();
  switch (req.op) {
    case 'room': {
      if (!r) return { re: 'room', tick: null, players: [], hostages: [] };
      const ids = [...(r as unknown as { players: Map<number, unknown> }).players.keys()];
      const players = ids.map((id) => { const p = r.player(id)!; const s = p.sim.walker.state; return { id, team: p.team, alive: p.alive, feet: [s.x, s.y, s.z] }; });
      const hostages = (r.extraction?.hostages ?? []).map((h) => ({ id: h.id, at: [...h.at], yaw: h.yaw, alive: h.alive, ai: h.ai.state, leader: h.leader, unit: h.ai.unit }));
      return { re: 'room', tick: r.tick, players, hostages };
    }
    case 'place': {
      const p = r && typeof req.id === 'number' ? r.player(req.id) : undefined;
      if (!p || !req.at) return { re: 'place', ok: false };
      p.sim.walker.place(req.at[0], req.at[1], req.at[2]);
      return { re: 'place', ok: true };
    }
    case 'drops': return { re: 'drops', drops: r?.takeDrops() ?? null };
    case 'arrange': {
      // Test setup deliberately uses the room's internal spawn and kill (as `./victoryServer.ts` does); what follows is
      // normal client/server traffic.
      const actor = r && typeof req.id === 'number' ? r.player(req.id) : undefined;
      if (!r || !actor?.alive) return { re: 'arrange', ok: false, error: 'no living actor' };
      const inner = r as unknown as {
        players: Map<number, { id: number; team: string; alive: boolean; sim: { walker: { state: { x: number; y: number; z: number } } } }>;
        map: { grid: ConstructorParameters<typeof Walker>[0] };
        spawn(p: unknown, kind: string, place: { at: readonly [number, number, number]; yaw: number }): void;
        kill(victim: unknown, by: unknown, weapon: null, how: string, cause: number, clip: string): void;
      };
      const victim = [...inner.players.values()].find((p) => p.team !== actor.team && p.alive);
      if (!victim) return { re: 'arrange', ok: false, error: 'no living seat of the other side' };
      for (const at of req.candidates ?? []) {
        if (!Array.isArray(at) || at.length !== 3 || !at.every(Number.isFinite)) continue;
        const w = new Walker(inner.map.grid);
        if (!w.place(at[0], at[1] + probeLiftOf('stand'), at[2])) continue;
        const checked = [w.state.x, w.state.y, w.state.z];
        if (!checked.every(Number.isFinite)) continue;
        inner.spawn(victim, 'respawn', { at, yaw: 0 });
        const s = victim.sim.walker.state, placed = [s.x, s.y, s.z];
        if (!placed.every((n, i) => n === checked[i])) return { re: 'arrange', ok: false, error: `placed ${JSON.stringify(placed)} differs from the checked ${JSON.stringify(checked)}` };
        inner.kill(victim, actor, null, 'weapon', 5, 'death_stand_chest01');
        return { re: 'arrange', ok: true, victim: victim.id, placed };
      }
      return { re: 'arrange', ok: false, error: 'no candidate the mover places' };
    }
    default: return { re: req.op ?? null, error: 'unknown op' };
  }
};
createInterface({ input: process.stdin }).on('line', (line) => { if (line.trim()) console.log(JSON.stringify(answer(line))); });
process.stdin.on('end', () => { clearInterval(rateWindows); void server.stop().then(() => process.exit(0)); });
