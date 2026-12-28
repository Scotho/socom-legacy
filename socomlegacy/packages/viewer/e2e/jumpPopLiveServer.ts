/**
 * Test-only match server for `jumpPopLive.spec.ts` (product track, a test: no page's or room's game behaviour changes):
 * the real `MatchServer`, as `./deathPagesServer` runs it, and one IPC fixture whose asks reach the room's own methods.
 * - `prepare`: a new round (`startRound(false)`: every seat at its start slot, alive);
 * - `place`: one seat respawned at a point, facing `yaw` (as `./bulletPassingServer` places its seats), with a full kit;
 * - `jumping`: answers once the seat's jump is `t` seconds old in the room, or null after `ms`;
 * - `log`: what the room did since the last ask -- each hit that flinched a seat (the command it was laid after, the
 *   action it met, whether that action was off right after) and each round it judged (told to the others, or refused and why).
 * - `slow`: a port that relays to this server, every byte `ms` late each way, the heartbeat's too: a slow line as the room
 *   measures one. (`&lag=` delays inside the page only; its browser answers the heartbeat at once, and the room reads 1 ms.)
 * The log is observation only: each wrapped method runs exactly as the room has it, its arguments and answer untouched.
 */
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { FsAssetSource } from '@s2u/archive/node';
import { MatchServer } from '../../match/src/server';

type V3 = [number, number, number];
interface Seat {
  id: number; team: string; alive: boolean; pingExact?: number;
  signals?: { unheardPop?: { windows: number; full: number; taken: number } };
  sim: { seq: number; walker: { action: { name: string; t: number } | null; state: { x: number; y: number; z: number; yaw: number } } };
}
interface FixtureRoom {
  players: Map<number, Seat>;
  state: { phase: string };
  startRound(newMatch: boolean): void;
  spawn(p: Seat, kind: 'start' | 'respawn', place?: { at: V3; yaw: number }): void;
  flinch(victim: Seat, part: number, was: number): void;
  fire(p: Seat, ev: { seq: number }): void;
  dropped(kind: string, why: string, p?: Seat, logOnly?: boolean, seq?: number): void;
  broadcast(ev: { type: string; id?: number }, except?: number): void;
}
type Ask =
  | { request: number; op: 'prepare' }
  | { request: number; op: 'log' }
  | { request: number; op: 'slow'; ms: number }
  | { request: number; op: 'place'; id: number; at: V3; yaw: number }
  | { request: number; op: 'jumping'; id: number; t: number; ms: number };
/** A hit that flinched a seat, and a round the room judged. */
export interface Hit { id: number; seq: number; part: number; action: string | null; t: number; popped: boolean }
export interface Judged { id: number; seq: number; told: boolean; why: string[] }

const server = new MatchServer({
  source: new FsAssetSource(process.env.SOCOM_DISC!), host: '127.0.0.1', port: Number(process.env.PORT), maps: ['MP2'],
  // A long round and no idle kick: neither the round's clock nor a still page ends the spec's tries (test windows).
  rules: 'classic', room: { roundSeconds: 3600, idleKickMs: 3_600_000 }, log: (e) => console.log(JSON.stringify(e)),
});
setInterval(() => server.resetRates(), 1000).unref();                // the production server's per-second windows
await server.start();

const watched = new WeakSet<object>();
const hits: Hit[] = [], rounds: Judged[] = [];
function watch(room: FixtureRoom): void {
  if (watched.has(room)) return;
  watched.add(room);
  let judging: Judged | null = null;
  const flinch = room.flinch.bind(room), fire = room.fire.bind(room), dropped = room.dropped.bind(room), broadcast = room.broadcast.bind(room);
  room.broadcast = (ev, except) => {
    if (judging && ev.type === 'shot' && ev.id === judging.id) judging.told = true;
    broadcast(ev, except);
  };
  room.dropped = (kind, why, p, logOnly, seq) => {
    if (kind === 'fire' && p) {
      if (judging) judging.why.push(why);
      else rounds.push({ id: p.id, seq: seq ?? -1, told: false, why: [why] });   // refused before it was judged
    }
    dropped(kind, why, p, logOnly, seq);
  };
  room.fire = (p, ev) => {
    judging = { id: p.id, seq: ev.seq, told: false, why: [] };
    rounds.push(judging);
    try { fire(p, ev); } finally { judging = null; }
  };
  room.flinch = (victim, part, was) => {
    const a = victim.sim.walker.action, met = { action: a?.name ?? null, t: a?.t ?? 0 };
    let told = false;
    const send = room.broadcast;
    room.broadcast = (ev, except) => { if (ev.type === 'flinch' && ev.id === victim.id) told = true; send(ev, except); };
    try { flinch(victim, part, was); } finally { room.broadcast = send; }
    if (told) hits.push({ id: victim.id, seq: victim.sim.seq, part, ...met, popped: met.action === 'jump' && victim.sim.walker.action?.name !== 'jump' });
  };
}
function roomOf(): FixtureRoom {
  const all = (server as unknown as { rooms: Map<string, unknown> }).rooms;
  const room = [...all.values()].map((r) => r as FixtureRoom).find((r) => r.players.size >= 2);
  if (!room) throw Error(`no room with two seats: ${all.size} rooms`);
  watch(room);
  return room;
}
function seatOf(room: FixtureRoom, id: number): Seat {
  const p = room.players.get(id);
  if (!p) throw Error(`no seat ${id}`);
  return p;
}
const view = (p: Seat) => {
  const s = p.sim.walker.state;
  return { id: p.id, team: p.team, alive: p.alive, feet: [s.x, s.y, s.z] as V3, yaw: s.yaw, seq: p.sim.seq, rtt: p.pingExact ?? null, window: p.signals?.unheardPop ? { ...p.signals.unheardPop } : null };
};

/** The slow line: timers of one length run in the order they were set, so the bytes keep theirs. */
function slowLine(ms: number, ready: (port: number) => void): void {
  const relay = createServer((page) => {
    const room = connect(Number(process.env.PORT), '127.0.0.1');
    const pass = (from: Socket, to: Socket): void => {
      from.setNoDelay(true);
      from.on('data', (d) => setTimeout(() => { if (to.writable) to.write(d); }, ms));
      from.on('close', () => setTimeout(() => to.destroy(), ms));
      from.on('error', () => from.destroy());
    };
    pass(page, room); pass(room, page);
  });
  relay.listen(0, '127.0.0.1', () => ready((relay.address() as AddressInfo).port));
}

process.on('message', (m: Ask) => {
  const answer = (o: object): void => { process.send?.({ request: m.request, ...o }); };
  try {
    if (m.op === 'slow') { slowLine(m.ms, (port) => answer({ port })); return; }
    const room = roomOf(), seats = () => [...room.players.values()].map(view);
    if (m.op === 'prepare') { room.startRound(false); answer({ seats: seats() }); return; }
    if (m.op === 'log') { answer({ hits: hits.splice(0), rounds: rounds.splice(0), seats: seats(), phase: room.state.phase }); return; }
    if (m.op === 'place') {
      if (room.state.phase === 'over') room.startRound(false);       // a try that killed its body ended the round
      const p = seatOf(room, m.id);
      room.spawn(p, 'respawn', { at: m.at, yaw: m.yaw });
      answer({ seat: view(p) });
      return;
    }
    const p = seatOf(room, m.id), from = Date.now();
    const timer = setInterval(() => {
      const a = p.sim.walker.action, up = a?.name === 'jump' && a.t >= m.t;
      if (!up && Date.now() - from < m.ms) return;
      clearInterval(timer);
      answer({ t: up ? a!.t : null });
    }, 4);
  } catch (e) {
    answer({ error: String(e) });
  }
});
