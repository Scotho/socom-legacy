// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { readKitTable } from '@s2u/scene';
import { loadSimMap } from '../../viewer/src/simMap';
import { encodeCommands, PROTOCOL_VERSION, TICK_HZ, type Command, type ServerEvent } from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

/**
 * Sandstorm piece 3 (lane MAPS, 2026-12-19; research 174 section 11): the helicopter's rockets FLY in the room. MP73's
 * `airstrike` fires `RPG` / `RPG Ammo` from `firepoint_left` and `firepoint_right` while `chopper1` flies its command-26
 * track; `FUN_0025ccb0` starts each round at the firing node's world position as the node stands THEN (D:L107229-107244,
 * `FUN_00310980`) along the direction node's turned and normalised vector (D:L107266-107281, `FUN_00269170`), and the
 * launch gives it `Muzzle_Velocity` along it (`FUN_003cb1a0` D:L320728-320729; online the scene round's `+4` bit 4 is set
 * before the launch, D:L107307-107308 with the image's 0x25d118 / 0x25d13c, so the rest branch D:L320723-320725 is not
 * taken). The round then flies as any rocket (the shared kernel) and goes off where it meets the map, or on its Timer1.
 *
 * Measured on agent/next 6926966030 before this piece (the lane's piece 0): the room queued each command as a
 * stationary round at the firepoint's REST placement -- (185.69, -8.72, 192.36) and (214.31, -8.72, 192.36), the parked
 * helicopter -- and sent twelve `sceneRound` events there 1200 ticks (RPG's Timer1, 20 s) after each command.
 *
 * The actual `Room` on the disc's MP73 with the disc's kit table; the authored action started directly (the radio's
 * admission is `radioMaterialAdmission.devdisc.test.ts`'s). Not a rendered round, not a capture of the original: the
 * helicopter's path rides `SI_SCRIPT_MOTION_PLACEHOLDER`, and the capture SANDSTORM-STRIKE-r0004 is owed. Every tick and
 * place below (the launch near x 2640, the impacts) is DERIVED -- the port's evaluator and kernel on the readings -- not
 * measured on the original; the counts and the speed are the readings' own (twelve commands, `Muzzle_Velocity` 400).
 */
const disc = process.env.SOCOM_DISC;
const have = !!disc && ['MP73.ZDB', 'ZWEAPON.ZAR'].every((p) => existsSync(resolve(disc, 'RUN', p)));

class Client implements Conn {
  events: { tick: number; ev: ServerEvent }[] = [];
  tick = (): number => 0;
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push({ tick: this.tick(), ev: JSON.parse(frame) as ServerEvent }); }
  close(): void { /* nothing */ }
}

type V3 = [number, number, number];
/** The firepoints' rest placements (`MapMeta.fireNodes`, the parked helicopter): where next's blasts went off. */
const REST: V3[] = [[185.68821716308594, -8.721307754516602, 192.356201171875], [214.31178283691406, -8.721307754516602, 192.356201171875]];
const far = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

async function setup() {
  const map = await loadSimMap(new FsAssetSource(disc!), 'RUN/MP73.ZDB');
  const kits = { table: readKitTable(readFileSync(resolve(disc!, 'RUN/ZWEAPON.ZAR'))), map: null };
  let now = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 900 }, null, kits);
  const clients = [new Client(), new Client()];
  clients.forEach((c, i) => { c.tick = () => room.tick; room.hello(i + 1, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${i + 1}`, map: 'MP73' }, `192.0.2.${i + 1}`); });
  const seqs = new Map<number, number>();
  const step = (n = 1): void => {
    for (let t = 0; t < n; t++) {
      for (const id of [1, 2]) {
        const p = room.player(id)!;
        const seq = Math.max(seqs.get(id) ?? 0, p.sim.seq) + 1;
        seqs.set(id, seq);
        const command: Command = { seq, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [command] }));
      }
      now += 1000 / TICK_HZ;
      room.step();
    }
  };
  step(10);
  const rounds = (c = clients[0]!): { tick: number; kind: string; at: V3 }[] => c.events
    .filter((e) => e.ev.type === 'sceneRound').map((e) => ({ tick: e.tick, kind: (e.ev as { kind: string }).kind, at: (e.ev as { at: V3 }).at }));
  return { room, clients, step, rounds };
}

describe.skipIf(!have)(`MP73's helicopter rockets fly in the room${have ? '' : ' (SKIPPED: SOCOM_DISC with RUN/MP73.ZDB and RUN/ZWEAPON.ZAR)'}`, () => {
  it('airstrike_1: each rocket leaves the flying helicopter at 400 u/s and goes off where it meets the map, not 20 s later at the parking place', async () => {
    const s = await setup();
    const start = s.room.tick;
    expect(s.room.world.executeAction('airstrike1', true)).toBe(true);
    // The first fire window opens 5 s after the call, 3 s after the press (research 174 section 11.2): tick +480.
    let seen: ReturnType<typeof s.room.sceneFlights>[number] | undefined;
    const pids = new Set<number>();
    let launchSpeed: number | null = null;
    for (let t = 0; t < 45 * TICK_HZ; t++) {
      s.step();
      for (const f of s.room.sceneFlights()) {
        if (!pids.has(f.pid)) {
          pids.add(f.pid);
          seen ??= f;
          // A round new this tick: one made in the world's step, flown the step's frames since -- at most a few frames of
          // the rocket's 980 u/s2 above its launch speed.
          if (launchSpeed === null) launchSpeed = Math.hypot(f.vel[0], f.vel[1], f.vel[2]);
        }
      }
    }
    expect(seen, 'a rocket in flight').toBeDefined();
    expect(seen!.kind).toBe('RPG');
    // Launched from the helicopter in the air on its track (the first window opens with `chopper1` near x 2640, y 250,
    // z 725 by the port's command-26 evaluator), not from its parking place.
    for (const rest of REST) expect(far(seen!.launch, rest)).toBeGreaterThan(1000);
    expect(seen!.launch[1]).toBeGreaterThan(200);
    // Muzzle_Velocity 400 (zweapon.rdr RPG), then RPG Ammo's AccelerationFactor 980 u/s2 for the frames flown since.
    expect(launchSpeed!).toBeGreaterThanOrEqual(400);
    expect(launchSpeed!).toBeLessThan(400 + 980 * 0.2);
    // Pattern 1's twelve rounds (five in the first window, seven in the second: the lane's piece 0 measured the commands).
    expect(pids.size).toBe(12);
    // Every round is gone by the end, and none is left to its stationary fuse at the parking place.
    expect(s.room.sceneFlights()).toEqual([]);
    const blasts = s.rounds().filter((r) => r.kind === 'RPG');
    expect(blasts).toHaveLength(12);
    // None at the parking place (the second window's last rockets come down some 700 u from it, on the map).
    for (const b of blasts) for (const rest of REST) expect(far(b.at, rest)).toBeGreaterThan(300);
    // A rocket may miss the map and run out its Timer1 in the air (20 s); at least one meets the map first -- its blast
    // comes before the earliest tick any fuse could run out (the first command, about +480, plus 1200).
    expect(blasts.some((b) => b.tick - start < 480 + 1200)).toBe(true);
    // Both pages are told the same blasts.
    expect(s.rounds(s.clients[1]!)).toEqual(s.rounds());
  }, 120_000);

  it('a new round drops the rockets in the air', async () => {
    const s = await setup();
    expect(s.room.world.executeAction('airstrike1', true)).toBe(true);
    for (let t = 0; t < 12 * TICK_HZ && s.room.sceneFlights().length === 0; t++) s.step();
    expect(s.room.sceneFlights().length).toBeGreaterThan(0);
    (s.room as unknown as { startRound(newMatch: boolean): void }).startRound(false);
    expect(s.room.sceneFlights()).toEqual([]);
    const before = s.rounds().length;
    s.step(3 * TICK_HZ);
    expect(s.rounds().length).toBe(before);
  }, 120_000);
});
