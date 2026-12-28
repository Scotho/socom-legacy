import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { surfaceMaterial } from '@s2u/scene';
import {
  aimPick, CAM_FAR, decodeSnapshot, encodeCommands, EYE_HEIGHT, headEye, headPoint, PROTOCOL_VERSION, simMapFromBytes, TICK_HZ,
  type Command, type ServerEvent,
} from '../../viewer/src/sim';
import { actionRayDetail } from '../../viewer/src/equipment';
import { actionTeamAllows } from '../../viewer/src/mapActions';
import { Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * LATER 976 (3) (the bodies seat, 2026-11-20; reading, pending review): a switch's second use in a round is the original's
 * to allow. `FUN_002b44e0` refuses a use only while the action's program runs (`+0x10`, D:L156798) or for a `one_shot`
 * record (bit 3, D:L157326-157328) once a run has completed (`+0x3e`, counted by the end callback `LAB_002b46d0`;
 * D:L156799-156800); no multiplayer record carries `one_shot`. The record's `+0x3f` bit 1 stops only a second SCORE
 * (D:L160627-160646). Most multiplayer switches end their own use by turning their node off (the pick finds nothing), but
 * MP73's radios turn off their shared parent `radio_call`, which their program turns back on 7 s after the helicopter's
 * program it waits for has ended (35.5 s; measured 35.4-36.4 s for DUNES), and the program ends 20 s later, by the disc
 * (RADIO_SAME_ROW_BUSY_READING; the recording has the plate shut at 51.5 s and open at 56.6 s, n = 1; research 174 s11.8).
 * So on MP73 a radio pressed again after its run is a second airstrike call, taken. Dev-disc test (MP73 is no fixture).
 */
const DISC = process.env.SOCOM_DISC;
const MP73 = DISC && existsSync(resolve(DISC, 'RUN/MP73.ZDB')) ? readFileSync(resolve(DISC, 'RUN/MP73.ZDB')) : null;
type V3 = [number, number, number];

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); else decodeSnapshot(frame); }
  close(): void {}
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

describe.skipIf(!MP73)(`LATER 976 (3): MP73's radio is called again after its run${MP73 ? '' : ' (SOCOM_DISC with RUN/MP73.ZDB absent)'}`, () => {
  it('either row finds no radio at 11 and 33 s; the row called is taken again at 67 s, as the original took it', () => {
    const map = forkSimMap(simMapFromBytes(new Uint8Array(MP73!), 'RUN/MP73.ZDB'));
    let now = 0, seed = 7;
    const room = new Room(map, null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 300 });
    const clients = new Map<number, Client>();
    for (const id of [1, 2]) {
      const c = new Client();
      clients.set(id, c);
      room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP73' }, `10.0.0.${id}`);
    }
    room.step();
    const seqs = new Map<number, number>();
    const step = (n = 1): void => {
      for (let i = 0; i < n; i++) {
        for (const id of [1, 2]) {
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
    const actions = room.world.meta.actions;
    const i = actions.findIndex((x) => x.node === 'radio_call_1');
    expect(i, 'MP73 radio_call_1').toBeGreaterThanOrEqual(0);
    const radio = actions[i]!;
    // The radio's own collision polygons (its node's owners): the point aimed at is their centre.
    const g = room.map.ground, starts: number[] = [];
    for (let k = 0, o = 0; k < g.fields.length / 6; k++) { starts.push(o); o += g.fields[k * 6]! * 3; }
    const own = g.owners.filter((w) => w.path.includes('radio_call_1'));
    const pts: V3[] = [];
    for (const w of own) for (let k = w.first; k < w.first + w.count; k++) {
      const n = g.fields[k * 6]!, o = starts[k]!;
      for (let j = 0; j < n; j++) pts.push([g.points[o + j * 3]!, g.points[o + j * 3 + 1]!, g.points[o + j * 3 + 2]!]);
    }
    const aim: V3 = pts.length ? [0, 1, 2].map((c) => pts.reduce((t, q) => t + q[c]!, 0) / pts.length) as V3 : radio.at;
    // Stand within reach of the radio and aim at it, as the page names its pick.
    const P = 1, p = room.player(P)!;
    room.player(2)!.sim.walker.place(radio.at[0] + 300, radio.at[1] + 40, radio.at[2] + 300);
    const tryFrom = (dx: number, dz: number): { path: string; point: V3 } | null => {
      p.sim.walker.place(aim[0] + dx, aim[1], aim[2] + dz);
      step(TICK_HZ);
      if (p.sim.walker.airborne) return null;
      // Sandstorm piece 7 (`RADIO_ACTION_PICK_READING`; from pull request #1082's 433ab5828a): the rig names its pick as
      // the ROOM's own head re-pick does -- the action-record query (`actionRayDetail`, the material callback
      // `ActionPage`'s) from the body's head over `CAM_FAR` -- where it used the generic `aimPick` from feet + EYE_HEIGHT
      // over 60 u. That older pick stood the actor on the furniture 12 u up at (947.1, 116.9, 1182.8) and named
      // `radio_call_1` at (939.8, 120.5, 1174.8); the action query from that body's head toward the point names the bomb's
      // `terrorist_tent` beyond (a page there shows the bomb's prompt), so the room refuses it ('walled';
      // `radioMaterialAdmission.devdisc.test.ts` holds that case). This test's subject is the second use after the run
      // (LATER 976); a page's own third-person press at every stand is `radioStandSweep.devdisc.test.ts`'s.
      const frame = p.cone.frame(p.sim.seq)!;
      const eye = headEye(room.map.grid, frame.feet, headPoint(frame), () => true);
      const d = [aim[0] - eye[0], aim[1] - eye[1], aim[2] - eye[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!);
      const far: V3 = [eye[0] + (d[0]! / l) * CAM_FAR, eye[1] + (d[1]! / l) * CAM_FAR, eye[2] + (d[2]! / l) * CAM_FAR];
      const hit = actionRayDetail(room.map.grid, eye, far, actions, (byte) => surfaceMaterial(byte, '')).pick;
      return hit && hit.path.includes('radio_call') ? { path: hit.path, point: hit.point as V3 } : null;
    };
    let hit: { path: string; point: V3 } | null = null;
    for (const [dx, dz] of [[12, 0], [-12, 0], [0, 12], [0, -12], [8, 8], [-8, 8], [8, -8], [-8, -8]] as const) if ((hit = tryFrom(dx, dz))) break;
    expect(hit, 'a pick on the radio within 12 u').not.toBeNull();
    const press = (): void => room.text(P, { type: 'action', seq: p.sim.seq, action: i, surface: hit! });
    room.takeDrops();
    press();
    expect(room.takeDrops(), 'the first call').toBeNull();
    expect(clients.get(P)!.of('action')).toHaveLength(1);
    // Inside the program: until the helicopter's own has ended (`airstrike`, called with flag 0x200) and 7 s more, the node
    // both radios hang on is off, so a press of EITHER row finds no radio.
    const other = actions.findIndex((x) => x.node === 'radio_call_2');
    const row = (action: number): void => room.text(P, { type: 'action', seq: p.sim.seq, action, surface: hit! });
    for (const [s, at] of [[11, 11], [22, 33]] as const) {
      step(s * TICK_HZ);
      for (const [action, name] of [[i, 'CLIFFS'], [other, 'DUNES']] as const) {
        row(action);
        expect(Object.keys(room.takeDrops() ?? {}), `${name} at ${at} s`).toEqual([expect.stringMatching(/^action: (missed|walled)$/)]);
      }
    }
    expect(clients.get(P)!.of('action')).toHaveLength(1);
    // Between the radio's return and here: `sandstormRadioReturn.devdisc` holds the recorded presses, on the page
    // (RADIO_SAME_ROW_BUSY_READING). MEASURED: its second and third CLIFFS menus were opened 67 to 71 s after the call before (2026-12-22).
    step(34 * TICK_HZ);
    press();
    expect(room.takeDrops(), 'after the run').toBeNull();
    expect(clients.get(P)!.of('action'), 'a second action event').toHaveLength(2);
  }, 120_000);
});

/**
 * LATER 976, the owner's split (2026-11-20, in the main controller's seat, verbatim: "The hide a used switch rule i suppose
 * exists for one-time switches like the crossroad bridge. how do we maintain that original logic in the same way the game
 * does and allow for both? the forge rule was meant for that instance unaware some switches allowed multiple"): in the
 * room, each multiplayer switch on the generic path, pressed once, run to its program's end, and pressed again at the same
 * point -- the eight one-time switches (their program turns their node off, so the line finds nothing) refuse the second
 * use in the round; MP73's two radios (their parent back on) take it. Dev-disc test (the maps are no fixtures).
 * Lane SJ (`ACTION_TEAM_GATE_READING`, `viewer/src/mapActions.ts`; `FUN_00592d50` D:L452008): a press runs nothing unless
 * the record's team mask shares a bit with the presser's side, so each switch is pressed by the seat its mask allows. Seat
 * 1 takes the Terrorists on the empty room's tie (`JOIN_TIE_SIDE_ADAPTATION`); the radios of MP61, MP62 and MP82 carry
 * `team 0` (research 174 sections 4 and 5, 175), so seat 2, the SEAL, presses them -- a Terrorist's press is refused
 * 'team' (`airstrikeRadios.devdisc.test.ts`), which is not the second use this test is about.
 */
const CASES: { stem: string; node: string; again: boolean }[] = [
  { stem: 'MP61', node: 'radio_call_1', again: false }, { stem: 'MP61', node: 'radio_call_2', again: false },
  { stem: 'MP62', node: 'epanel_light_di', again: false }, { stem: 'MP62', node: 'radio_call_1', again: false },
  { stem: 'MP62', node: 'radio_call_2', again: false }, { stem: 'MP72', node: 'seal_callstrike_1', again: false },
  { stem: 'MP72', node: 'terrorist_callstrike_1', again: false }, { stem: 'MP82', node: 'radio_call', again: false },
  { stem: 'MP73', node: 'radio_call_1', again: true }, { stem: 'MP73', node: 'radio_call_2', again: true },
];
const zdb = (stem: string): Uint8Array | null => DISC && existsSync(resolve(DISC, `RUN/${stem}.ZDB`)) ? new Uint8Array(readFileSync(resolve(DISC, `RUN/${stem}.ZDB`))) : null;
const ALL = CASES.every((c) => zdb(c.stem) !== null);

describe.skipIf(!ALL)(`LATER 976: a one-time switch refuses its second use in a round, MP73's radio takes it${ALL ? '' : ' (SOCOM_DISC with the maps absent)'}`, () => {
  for (const c of CASES) {
    it(`${c.stem} ${c.node}: the second press after the run is ${c.again ? 'taken' : 'refused'}`, () => {
      const map = forkSimMap(simMapFromBytes(zdb(c.stem)!, `RUN/${c.stem}.ZDB`));
      let now = 0, seed = 7;
      const room = new Room(map, null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 600 });
      const client = new Client();
      room.hello(1, client, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: c.stem }, `10.0.0.${1}`);
      room.hello(2, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: '', map: c.stem }, `10.0.0.${2}`);
      room.step();
      let seq = 0;
      const step = (n = 1): void => {
        for (let k = 0; k < n; k++) {
          for (const id of [1, 2]) {
            const p = room.player(id);
            if (!p) continue;
            seq = Math.max(seq, p.sim.seq) + 1;
            const cmd: Command = { seq, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
            room.binary(id, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
          }
          now += 1000 / TICK_HZ;
          room.step();
        }
      };
      const i = room.world.meta.actions.findIndex((x) => x.node === c.node);
      expect(i, `${c.stem} ${c.node}`).toBeGreaterThanOrEqual(0);
      const a = room.world.meta.actions[i]!;
      // The presser: the seat whose side the record's mask allows (ACTION_TEAM_GATE_READING), the other one parked.
      const P = ([1, 2] as const).find((id) => actionTeamAllows(a, room.player(id)!.team)) ?? 0;
      expect(P, `${c.node}: a seat its team mask allows`).toBeGreaterThan(0);
      // The switch's own collision polygons (its node's owners): the point aimed at is their centre.
      const g = room.map.ground, starts: number[] = [];
      for (let k = 0, o = 0; k < g.fields.length / 6; k++) { starts.push(o); o += g.fields[k * 6]! * 3; }
      const pts: V3[] = [];
      for (const w of g.owners.filter((x) => x.path === a.path || x.path.startsWith(`${a.path}/`))) for (let k = w.first; k < w.first + w.count; k++) {
        for (let j = 0, n = g.fields[k * 6]!, o = starts[k]!; j < n; j++) pts.push([g.points[o + j * 3]!, g.points[o + j * 3 + 1]!, g.points[o + j * 3 + 2]!]);
      }
      expect(pts.length, `${c.node}: its collision`).toBeGreaterThan(0);
      const aim = [0, 1, 2].map((k) => pts.reduce((t, q) => t + q[k]!, 0) / pts.length) as V3;
      const p = room.player(P)!;
      room.player(3 - P)!.sim.walker.place(aim[0] + 400, aim[1] + 40, aim[2] + 400);
      let hit: { path: string; point: V3 } | null = null;
      search: for (const r of [10, 14, 18, 6, 22]) for (const dy of [0, -15, 10, -30, 25]) for (let q = 0; q < 16; q++) {
        const ang = q * Math.PI / 8;
        p.sim.walker.place(aim[0] + Math.cos(ang) * r, aim[1] + dy, aim[2] + Math.sin(ang) * r);
        step(6);
        const s = p.sim.walker.state, eye: V3 = [s.x, s.y + EYE_HEIGHT, s.z];
        const d = [aim[0] - eye[0], aim[1] - eye[1], aim[2] - eye[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!);
        const far: V3 = [eye[0] + (d[0]! / l) * 60, eye[1] + (d[1]! / l) * 60, eye[2] + (d[2]! / l) * 60];
        const h = aimPick(room.map.grid, eye, far);
        if (!h || !(h.path === a.path || h.path.startsWith(`${a.path}/`))) continue;
        room.takeDrops();
        room.text(P, { type: 'action', seq: p.sim.seq, action: i, surface: { path: h.path, point: h.point as V3 } });
        if (!Object.keys(room.takeDrops() ?? {}).some((k) => k.startsWith('action:'))) { hit = { path: h.path, point: h.point as V3 }; break search; }
      }
      expect(hit, `${c.node}: a first press taken from some spot within 22 u`).not.toBeNull();
      expect(client.of('action')).toHaveLength(1);
      for (let t = 0; t < 120 * TICK_HZ && room.world.busy; t++) step();
      expect(room.world.busy, `${c.node}: its program ended`).toBe(false);
      room.takeDrops();                                              // the steps' own command drops, not the press's
      room.text(P, { type: 'action', seq: p.sim.seq, action: i, surface: hit! });
      const refused = Object.keys(room.takeDrops() ?? {}).filter((k) => k.startsWith('action:'));
      if (c.again) {
        expect(refused, `${c.node}: the second use taken`).toEqual([]);
        expect(client.of('action')).toHaveLength(2);
      } else {
        expect(refused, `${c.node}: the second use refused`).toHaveLength(1);
        console.log(`LATER 976: ${c.stem} ${c.node} second press: ${refused[0]}`);
        expect(client.of('action')).toHaveLength(1);
        expect(room.world.isActive(a.path), `${c.node}: refused because its node is off`).toBe(false);
      }
    }, 120_000);
  }
});
