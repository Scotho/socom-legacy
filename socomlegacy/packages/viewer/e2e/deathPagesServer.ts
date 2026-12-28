/**
 * Test-only match server for `deathPages.spec.ts` (DEATH-PAGES, LATER 979; a browser-test fixture -- product track, no
 * page's or room's game behaviour changes): the real `MatchServer` on the spec's own port, the run's validation map
 * (`./validationMaps`: MP2 unless `S2U_VALIDATION_MAP` names another), and one IPC fixture whose asks reach the room's
 * own methods, as `./victoryServer` and `./bulletPassingServer` reach them:
 * - `seats`: every seat as the room has it (id, side, alive, away, feet, yaw, the death clip it keeps for a joiner);
 * - `prepare`: a new round (`startRound(false)`: every seat at its start slot, alive -- the seat that joined after the
 *   launch countdown a ghost no more);
 * - `respawn`: a dead seat stood again where it lies, facing as it faced (`spawn(p, 'respawn', { at, yaw })`);
 * - `kill`: a living seat killed by another with a NAMED death clip, through the room's own `kill` -- the clip the room's
 *   pick (`deathClip`, `FUN_005a0950`) would draw from its list, here forced so that every page is asked about the same
 *   face-down clip. Everything after it is the room's: the `kill` event to every page, the dead body in every snapshot,
 *   the join envelope's corpse (`joinWire`) for a page that joins later;
 * - `away`: a dead seat's body taken out of the snapshots for `ms` by the room's own `takeAway` (NET-RES-2b: what a
 *   dead seat's dropped connection does at once, `bodyHoldable` false for the dead) and then given back dead (`away`
 *   cleared: what its page's resume does for a dead seat, which "stays so"), so every other page's copy of the body is
 *   rebuilt while the seat is dead (LATER 939's "a frame without the body"). The page's socket is never closed: the
 *   room's side of a drop and a return, nothing else.
 * Never imported by the game.
 */
import { FsAssetSource } from '@s2u/archive/node';
import { MatchServer } from '../../match/src/server';
import type { Room } from '../../match/src/room';
import { validationMap } from './validationMaps';

type V3 = [number, number, number];
interface Seat {
  id: number; team: 'seal' | 'terrorist'; alive: boolean; away: boolean; deathClip: string | null;
  sim: { walker: { state: { x: number; y: number; z: number; yaw: number } } };
}
interface FixtureRoom {
  readonly rules: string;
  players: Map<number, Seat>;
  startRound(newMatch: boolean): void;
  spawn(p: Seat, kind: 'start' | 'respawn', place?: { at: V3; yaw: number }): void;
  kill(victim: Seat, killer: Seat | null, weapon: string | null, how: string, cause: number, clip: string | null): void;
  takeAway(p: Seat, drop: number): void;
}
type Ask =
  | { request: number; op: 'seats' | 'prepare' }
  | { request: number; op: 'respawn'; id: number }
  | { request: number; op: 'kill'; victim: number; killer: number; clip: string }
  | { request: number; op: 'away'; id: number; ms: number };

const MAP = validationMap();
const server = new MatchServer({
  source: new FsAssetSource(process.env.SOCOM_DISC!), host: '127.0.0.1', port: Number(process.env.PORT), maps: [MAP],
  // Classic (the original's create-game default): a corpse lies whole for the round on every page, the dying page's
  // own too (`corpseShownS`), so the longest clip (`death_stand_groin02`, 8.1 s) is read at rest before any fade. A long
  // round and no idle kick, so neither the round's clock nor a still page ends the spec's deaths (test windows, not
  // readings: the spec's pages stand still between its asks).
  rules: 'classic', room: { roundSeconds: 1800, idleKickMs: 3_600_000 }, log: (e) => console.log(JSON.stringify(e)),
});
setInterval(() => server.resetRates(), 1000).unref();                // the production server's per-second windows
await server.start();

function roomOf(): FixtureRoom {
  const rooms = (server as unknown as { rooms: Map<string, Room> }).rooms;
  const room = [...rooms.values()].find((r) => (r as unknown as FixtureRoom).players.size > 0);
  if (!room) throw Error(`no room with a seat: ${rooms.size} rooms`);
  return room as unknown as FixtureRoom;
}
function seatOf(room: FixtureRoom, id: number): Seat {
  const p = room.players.get(id);
  if (!p) throw Error(`no seat ${id}`);
  return p;
}
const view = (p: Seat) => {
  const s = p.sim.walker.state;
  return { id: p.id, team: p.team, alive: p.alive, away: p.away, deathClip: p.deathClip ?? null, feet: [s.x, s.y, s.z] as V3, yaw: s.yaw };
};
const seats = (room: FixtureRoom) => ({ rules: room.rules, seats: [...room.players.values()].map(view) });

/** The bullet cause (`DEATH_CAUSE.BULLET`, research 91 section 3: `FUN_005abbc0` L464731). */
const BULLET = 5;

process.on('message', (m: Ask) => {
  try {
    const room = roomOf();
    if (m.op === 'seats') { process.send?.({ request: m.request, ok: true, ...seats(room) }); return; }
    if (m.op === 'prepare') {
      room.startRound(false);
      process.send?.({ request: m.request, ok: true, ...seats(room) });
      return;
    }
    if (m.op === 'respawn') {
      const p = seatOf(room, m.id), s = p.sim.walker.state;
      if (p.alive) throw Error(`seat ${m.id} is alive`);
      room.spawn(p, 'respawn', { at: [s.x, s.y, s.z], yaw: s.yaw });
      process.send?.({ request: m.request, ok: true, seat: view(p) });
      return;
    }
    if (m.op === 'kill') {
      const victim = seatOf(room, m.victim), killer = seatOf(room, m.killer);
      if (!victim.alive) throw Error(`seat ${m.victim} is dead already`);
      room.kill(victim, killer, null, 'weapon', BULLET, m.clip);
      console.log(JSON.stringify({ fixtureKill: { victim: m.victim, killer: m.killer, clip: m.clip, seat: view(victim) } }));
      process.send?.({ request: m.request, ok: true, seat: view(victim) });
      return;
    }
    if (m.op === 'away') {
      const p = seatOf(room, m.id);
      if (p.alive) throw Error(`seat ${m.id} is alive: the fixture takes only a dead seat's body away`);
      room.takeAway(p, Date.now());
      const went = view(p);
      setTimeout(() => {
        p.away = false;
        console.log(JSON.stringify({ fixtureAway: { id: m.id, ms: m.ms, back: view(p) } }));
        process.send?.({ request: m.request, ok: true, went, back: view(p) });
      }, m.ms);
      return;
    }
    throw Error(`unknown ask ${JSON.stringify(m)}`);
  } catch (e) {
    process.send?.({ request: m.request, error: String(e) });
  }
});
