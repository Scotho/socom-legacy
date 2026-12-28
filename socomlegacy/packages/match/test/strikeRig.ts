import { existsSync, readFileSync } from 'node:fs';
import { join as pathJoin } from 'node:path';
import { expect } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { probeGround, readKitTable } from '@s2u/scene';
import { apply4 } from '../../viewer/src/doorMath';
import { loadSimMap } from '../../viewer/src/simMap';
import { killLine } from '../../viewer/src/netPage';
import {
  actionAtPick, aimPick, encodeCommands, EYE_HEIGHT, PROTOCOL_VERSION, SNAPSHOT_HZ, TICK_HZ, type Command, type MapAction, type ServerEvent, type SimMap,
} from '../../viewer/src/sim';
import { FileRecorder } from '../src/replay/recorder';
import { decodeRecords, REPLAY_FORMAT_VERSION } from '../src/replay/format';
import { MatchRecorder, type RoomStreamSource } from '../src/stats/matchRecord';
import { Room, type Conn, type RoundOverReport } from '../src/room';

/** LATER 3178's dev-disc rig: a room on a BREACH map, its radio's strike called by a seat, every event to a replay file and a match record. */
export const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? pathJoin(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(pathJoin(d, 'RUN/MP61.ZDB')) && existsSync(pathJoin(d, 'RUN/ZWEAPON.ZAR')));
export const HAVE = (stem: string): boolean => !!DISC && existsSync(pathJoin(DISC, `RUN/${stem}.ZDB`));
export const SKIPPED = DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT absent -- skipped';

export type V3 = [number, number, number];
export type Side = 'seal' | 'terrorist';
class Client implements Conn {
  events: ServerEvent[] = [];
  frames: Uint8Array[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); else this.frames.push(frame.slice()); }
  close(): void { /* nothing */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] { return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[]; }
}

const maps = new Map<string, Promise<SimMap>>();
/** A room on `stem`, its friendly-fire setting as given; seat 1 (the host, unless `hostSeat` says another or none) and the rest join on the sides given. Every event goes to a replay file and a match record too. */
export async function rig(stem: string, sides: Side[], allowFriendlyFire = false, hostSeat: () => number | null = () => 1) {
  const loaded = maps.get(stem) ?? loadSimMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`);
  maps.set(stem, loaded);
  const map: SimMap = { ...await loaded, gameType: stem === 'MP82' ? 5 : 1 };
  const kits = { table: readKitTable(readFileSync(pathJoin(DISC!, 'RUN/ZWEAPON.ZAR'))), map: null };
  let now = 0;
  const bytes: Buffer[] = [], reports: RoundOverReport[] = [];
  const file = new FileRecorder({
    format: REPLAY_FORMAT_VERSION, protocol: PROTOCOL_VERSION, build: { commit: 'abc1234', dirty: false, branch: 'x', branchCreated: null }, map: stem, rules: 'classic',
    gameType: null, tickHz: TICK_HZ, snapshotHz: SNAPSHOT_HZ, kind: 'solo', serverName: null, startedAt: '2026-12-22T00:00:00.000Z', session: { id: '20261222-1a2b', segment: 0 },
  }, (b) => { bytes.push(Buffer.from(b)); });
  let room!: Room;
  const source: RoomStreamSource = {
    game: 7, match: () => room.currentMatch(), map: () => stem, gameType: () => 1, settings: () => ({}) as ReturnType<RoomStreamSource['settings']>, lobbyName: () => '', host: () => '101',
    accountOf: (id) => String(100 + id), now: () => 0,
    seats: () => room.lobby.players().flatMap((p) => (p.team === 'seal' || p.team === 'terrorist' ? [{ id: p.id, name: p.name, team: p.team }] : [])),
  };
  const record = new MatchRecorder(source);
  const recorder = {
    snapshot: (...a: Parameters<FileRecorder['snapshot']>) => { file.snapshot(...a); record.stream.snapshot(...a); },
    event: (t: number, e: ServerEvent) => { file.event(t, e); record.stream.event(t, e); },
    players: (...a: Parameters<FileRecorder['players']>) => { file.players(...a); record.stream.players(...a); },
    close: () => undefined,
  };
  room = new Room(map, null, {
    now: () => now, random: () => 0.5, launchCountdownS: 0, rules: 'classic', roundSeconds: 900, allowFriendlyFire, hostSeat, recorder, onRoundStart: (n) => { if (n === 1) record.open(); }, onRoundOver: (r) => { reports.push(r); },
  }, null, kits);
  const clients = new Map<number, Client>();
  const join = (id: number, side: Side): void => {
    const c = new Client();
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: stem }, `192.0.2.${id}`, { side });
  };
  const leave = (id: number): void => { room.leave(id); clients.delete(id); };
  sides.forEach((side, i) => join(i + 1, side));
  const seqs = new Map<number, number>();
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      for (const id of clients.keys()) {
        const p = room.player(id);
        if (!p) continue;
        const seq = Math.max(seqs.get(id) ?? 0, p.sim.seq) + 1;
        seqs.set(id, seq);
        const c: Command = { seq, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
      }
      now += 1000 / TICK_HZ;
      room.step();
    }
  };
  step(10);
  sides.forEach((side, i) => expect(room.player(i + 1)!.team).toBe(side));
  const row = (descriptor: string): MapAction => room.world.meta.actions.find((a) => a.descriptor === descriptor)!;
  /** Seat `id` at the radio, asking for the row as the radio's menu does; then put back where it stood. */
  const call = (id: number, descriptor: string): void => {
    const a = row(descriptor), s = room.player(id)!.sim.walker, home: V3 = [s.state.x, s.state.y, s.state.z];
    for (const r of [14, 18, 22, 10, 26, 6, 28]) for (let deg = 0; deg < 360; deg += 10) {
      const x = a.at[0] + r * Math.sin(deg * Math.PI / 180), z = a.at[2] + r * Math.cos(deg * Math.PI / 180);
      for (const g of probeGround(room.map.grid, x, z)) {
        if (g.normal[1] < 0.8 || Math.abs(g.y - a.at[1]) > 45) continue;
        const feet: V3 = [x, g.y, z], eye: V3 = [x, g.y + EYE_HEIGHT, z], d = [a.at[0] - eye[0], a.at[1] - eye[1], a.at[2] - eye[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!);
        const hit = aimPick(room.map.grid, eye, [eye[0] + (d[0]! / l) * 200, eye[1] + (d[1]! / l) * 200, eye[2] + (d[2]! / l) * 200]);
        if (!hit) continue;
        const surface = { path: hit.path, point: [hit.point[0]!, hit.point[1]!, hit.point[2]!] as V3 };
        if (actionAtPick([a], surface, feet) === null) continue;
        s.place(...feet);
        step(10);
        room.takeDrops();
        room.text(id, { type: 'action', seq: room.player(id)!.sim.seq, action: room.world.meta.actions.indexOf(a), surface });
        step(2);
        expect(room.takeDrops() ?? {}).toEqual({});
        expect(clients.get(1)!.of('action').at(-1)).toMatchObject({ by: id });
        s.place(...home);
        return;
      }
    }
    throw new Error(`${stem} ${descriptor}: no floor in reach with a line to the radio`);
  };
  /** Seat `id` on the highest floor at or under `at` (the round's point), `dx` aside. */
  const stand = (id: number, at: readonly number[], dx = 0): void => {
    const ys = probeGround(room.map.grid, at[0]! + dx, at[2]!).filter((g) => g.normal[1] >= 0.8 && g.y <= at[1]! + 2).map((g) => g.y);
    expect(ys.length, `a floor under ${at.join(' ')}`).toBeGreaterThan(0);
    room.player(id)!.sim.walker.place(at[0]! + dx, Math.max(...ys), at[2]!);
  };
  const nodeAt = (name: string): V3 => {
    const paths = [...room.world.meta.worlds!.keys()].filter((p) => p.split(/[/=]/).at(-1)!.toLowerCase() === name);
    expect(paths).toHaveLength(1);
    return apply4(room.world.meta.worlds!.get(paths[0]!)! as number[], 0, 0, 0) as V3;
  };
  const counts = (id: number) => {
    const p = room.player(id)! as unknown as { kills: number; deaths: number; suicides: number; teamKills: number };
    return { kills: p.kills, deaths: p.deaths, suicides: p.suicides, teamKills: p.teamKills };
  };
  /** Steps until `victim` is dead (the strike's 20 s and a little). */
  const untilDead = (victim: number): void => { for (let i = 0; i < 25 * TICK_HZ && room.player(victim)!.alive; i++) step(); expect(room.player(victim)!.alive).toBe(false); };
  const kills = (of = 1) => clients.get(of)!.of('kill');
  const line = (of: number): string => { const k = kills(of).at(-1)!; return killLine(k.how, k.how === 'orphan' ? k.killerName ?? null : k.killer === null ? null : `p${k.killer}`, `p${k.victim}`, k.weapon); };
  const replayed = () => { file.close('closed'); return decodeRecords(Buffer.concat(bytes)).records; };
  return { room, step, join, leave, call, stand, nodeAt, counts, untilDead, kills, line, replayed, record, reports, clients };
}
export const NONE = { kills: 0, deaths: 0, suicides: 0, teamKills: 0 };
