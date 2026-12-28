import { describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { aimPick, encodeCommands, EYE_HEIGHT, PROTOCOL_VERSION, simMapFromBytes, TICK_HZ, type Command, type ServerEvent } from '../../viewer/src/sim';
import { ACTION_TEAM_MASK_ALL, actionTeamAllows, actionTeamMask } from '../../viewer/src/mapActions';
import { Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * Lane SJ card R2 (research 174 section 10; reading, pending review): the room holds every map action's press to the
 * original's team test -- the record's `+0x30` mask AND the seat's team word, non-zero (`FUN_00592d50`
 * D:L452003-452011), the mask folded from every `team` entry and every bit with none (`FUN_00533c10` D:L400723-400762,
 * `FUN_002b49f0` D:L157059) -- through the page's own reader (`viewer/src/mapActions.ts` `actionTeamAllows`). On the
 * fixture's MP72 `seal_callstrike_1` carries no `team`: both sides may press it (Crossroads' switches, research 213).
 * The other cases give that record a synthetic mask.
 */
const MP72 = fixture('RUN/MP72.ZDB');
type V3 = [number, number, number];
/** The SEAL switch's face at z 1831.6, aimed at from the south (`sceneRoundPresser.test.ts`; research 213 s4). */
const SWITCH_FACE: V3 = [1089.5, 100.27, 1831.6];

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void {}
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

function setUp(teams?: number[]) {
  const map = forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB'));
  const record = map.meta!.actions.find((x) => x.node === 'seal_callstrike_1')!;
  if (teams !== undefined) record.teams = teams;                 // the synthetic mask
  let now = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 600 });
  const clients = new Map<number, Client>();
  for (const id of [1, 2]) {
    const c = new Client();
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: 'MP72' }, `10.0.0.${id}`);
  }
  room.step();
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
  const seal = room.player(1)!.team === 'seal' ? 1 : 2, terrorist = 3 - seal;
  /** Seat `id` presses `seal_callstrike_1` from 20 u south of its face; the room's refusals of it. */
  const press = (id: number): Record<string, number> => {
    const p = room.player(id)!;
    p.sim.walker.place(1089.5, 95, 1851.4);
    step(10);
    const s = p.sim.walker.state;
    const eye: V3 = [s.x, s.y + EYE_HEIGHT, s.z];
    const d = [SWITCH_FACE[0] - eye[0], SWITCH_FACE[1] - eye[1], SWITCH_FACE[2] - eye[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!);
    const hit = aimPick(room.map.grid, eye, [eye[0] + (d[0]! / l) * 200, eye[1] + (d[1]! / l) * 200, eye[2] + (d[2]! / l) * 200])!;
    expect(hit.path).toBe('worldmodel/seal_callstrike_1');
    room.takeDrops();
    const action = room.world.meta.actions.indexOf(record);
    room.text(id, { type: 'action', seq: p.sim.seq, action, surface: { path: hit.path, point: hit.point as V3 } });
    return room.takeDrops() ?? {};
  };
  return { room, record, seal, terrorist, press, actions: () => clients.get(1)!.of('action') };
}

describe(`lane SJ R2: the room team gate on a map action${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('a record with no team entry has every bit: both teams allowed by the reader', () => {
    expect(actionTeamMask({})).toBe(ACTION_TEAM_MASK_ALL);
    expect(actionTeamAllows({}, 'seal')).toBe(true);
    expect(actionTeamAllows({}, 'terrorist')).toBe(true);
  });

  it.skipIf(!MP72)('the fixture record carries no team, and a Terrorist press of it is taken', () => {
    const s = setUp();
    expect(s.record.teams).toBeUndefined();
    expect(s.press(s.terrorist)).toEqual({});
    expect(s.actions()).toMatchObject([{ by: s.terrorist }]);
  });

  it.skipIf(!MP72)('a synthetic team 8 refuses the SEAL with team and runs nothing; team 0 refuses the Terrorist', () => {
    const t8 = setUp([8]);
    expect(t8.press(t8.seal)).toEqual({ 'action: team': 1 });
    expect(t8.actions()).toEqual([]);
    expect(t8.press(t8.terrorist)).toEqual({});
    const t0 = setUp([0]);
    expect(t0.press(t0.terrorist)).toEqual({ 'action: team': 1 });
    expect(t0.actions()).toEqual([]);
  });
});
