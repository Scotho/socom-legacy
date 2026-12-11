import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { materialTable, type CollisionOwner, type GridParams, type SpawnSlot, type WeaponRecord, type WorldPoly } from '@s2u/scene';
import { Accuracy, fireInterval, perturb } from '../../viewer/src/accuracy';
import {
  Button, cameraLook, encodeCommands, EYE_HEIGHT, faceToward, groundGrid, packGround, PROTOCOL_VERSION, ringFor, ShotCone, TICK_HZ,
  type ClientEvent, type Command, type ServerEvent, type SimMap,
} from '../../viewer/src/sim';
import { claimDepth } from '../../viewer/src/net/shotCone';
import type { ReplayRefusal } from '../src/replay/format';
import type { RoomRecorder } from '../src/replay/recorder';
import { Room, type Conn } from '../src/room';

/**
 * R510, the cone refusals (the read-only finding of 2026-12-03, section 4 and section 7 item 2's room test): a
 * CHARACTERISATION of the room's side, green today -- it pins the mechanism the replays show, whatever the page's cause.
 * In two replays every run of `fire: cone: cone` was the room MOVING the claim's aim point: the page's `at` stood on a
 * near, thin face (16 to 60 units from the eye) that the room's eye query looks through (`aimQueryAdmits` 'eye' and
 * `aimHitKept` over the room's table), no body vouched for it, so `ShotCone.aimPoint` put it on the room's own hull hit
 * (the wall behind) and `check` judged the round's direction about the muzzle-to-ROOM-point line -- tens of degrees off
 * the page's own muzzle-to-`at` line, about which the page rolled it. Each round is refused on its own while the eye,
 * the muzzle and that face stay in line.
 *
 * The grid: a flat floor, a CHAINLINK_FENCE panel (PENETRATION 0.98, looked through by the room's table) across the look
 * at z 30 and a STONE wall at z 200; the shooter's feet at the origin facing +z, the third-person eye behind them. The
 * page's model is LATER 326's harness (`roomRefusedRoundCone.test.ts`, `roomConeRefusedBloom.test.ts`): the page's own
 * `Accuracy` on the same commands, blooming every round it fires. Each claim is the page's `FireCore.ray` with a muzzle:
 * the eye's bare look (`aim`), the aim point `at` on it, and `dir` rolled at the muzzle about muzzle-to-`at` inside the
 * page's cone, its offsets x 1 / f (`claimDepth`; the radius unscaled), half its radius toward a corner. The muzzle stands
 * 6 to the side, 4 down and 6 ahead of the harness's head (`feet + EYE_HEIGHT`), within the room's start reach.
 *
 *  - The control: `at` on the WALL (where the room's eye query lands; a page with its table) -- every round taken.
 *  - The pinned case: `at` on the PANEL (a page whose eye ray kept it: candidate A) -- every round refused `fire: cone:
 *    cone`, the refusal record's `roomAt` on the wall and its `at` on the panel.
 */

const PIN = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../scene/test/golden/weapon-records.json'), 'utf8')) as { records: Record<string, WeaponRecord> };
const byName = (name: string): WeaponRecord => Object.values(PIN.records).find((w) => w.name === name)!;
const M4A1 = byName('M4A1'), DE = PIN.records['7']!;
type V3 = [number, number, number];
type Fire = Extract<ClientEvent, { type: 'fire' }>;
const TICK_MS = 1000 / TICK_HZ;
const unitV = (a: readonly number[]): V3 => { const l = Math.hypot(a[0]!, a[1]!, a[2]!); return [a[0]! / l, a[1]! / l, a[2]! / l]; };
const sub = (a: readonly number[], b: readonly number[]): V3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const angleDeg = (a: readonly number[], b: readonly number[]): number => {
  const u = unitV(a), v = unitV(b);
  return (Math.acos(Math.min(1, Math.max(-1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) * 180) / Math.PI;
};
const cycleOf = (rec: WeaponRecord): number => Math.min(...rec.fireModes.filter((m) => m > 0).map((m) => fireInterval(rec.fireWait, m)), rec.fireWait) * TICK_HZ - 1;
const STILL = { stance: 'stand' as const, rawStance: 'stand' as const, velocity: [0, 0, 0] as V3, airborne: false, yawRate: 0, pitchRate: 0, zoomState: 0, sticks: { forward: 0, right: 0, turn: 0, pitch: 0 } };

const TABLE = materialTable();
const byte = (name: string): number => { const i = TABLE.findIndex((m) => m.name === name); if (i < 2) throw new Error(`no material ${name}`); return i; };
const PANEL_Z = 30, WALL_Z = 200;

function panelMap(): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const poly = (path: string, ditype: number, material: number, points: number[]): WorldPoly =>
    ({ modelName: 'worldmodel', path, region: 0, ditype, material, ptcount: 4, cameratype: 0, points: Float32Array.from(points) });
  const polys: WorldPoly[] = [
    poly('worldmodel/floor', 3, 25, [-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
    poly('worldmodel/fence', 2, byte('CHAINLINK_FENCE'), [-300, 0, PANEL_Z, 300, 0, PANEL_Z, 300, 120, PANEL_Z, -300, 120, PANEL_Z]),
    poly('worldmodel/wall', 2, byte('STONE'), [-600, 0, WALL_Z, 600, 0, WALL_Z, 600, 300, WALL_Z, -600, 300, WALL_Z]),
  ];
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: 'worldmodel', path: `${p.path}0`, first: i, count: 1 }));
  const ground = packGround(params, polys, owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [slot(0, i, -400, -200 - i * 50), slot(1, i, 400, -200 - i * 50)]);
  const respawns = [0, 1, 2].flatMap((i) => [slot(0, i, -600, -500 - i * 100), slot(1, i, 600, -500 - i * 100)]);
  return { stem: 'MP99', name: 'PANEL', ground, grid: groundGrid(ground), spawns: null, slots, respawns, notes: [] };
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
}

/** A held burst of `total` rounds whose `at` is on the panel or on the wall: each round's outcome and the refusals. */
function burst(on: 'panel' | 'wall', total = 12) {
  let now = 0, s = 1;
  const refusals: ReplayRefusal[] = [];
  const recorder: RoomRecorder = {
    snapshot: () => undefined, event: () => undefined, players: () => undefined, close: () => undefined,
    refusal: (_tick, r) => { refusals.push(r); },
  };
  const room = new Room(panelMap(), null, { now: () => now, random: () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, launchCountdownS: 0, recorder }, null, null);
  for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP99' }, `10.0.0.${id}`);
  room.step();
  const p = room.player(1)!, q = room.player(2)!;
  const P = p as unknown as { records: [WeaponRecord, WeaponRecord]; cone: ShotCone; mags: { rounds(): number }[] };
  P.records = [M4A1, DE]; P.cone = new ShotCone(M4A1); P.mags = [ringFor(M4A1), ringFor(DE)];
  p.sim.walker.place(0, 20, 0); q.sim.walker.place(-600, 20, -600);   // the other far behind: no body vouches for a near `at`
  const R = room as unknown as { fire: (pp: unknown, ev: Fire) => void };
  const orig = R.fire.bind(room);
  const outs: { seq: number; out: string }[] = [];
  R.fire = (pp: unknown, ev: Fire): void => { room.takeDrops(); orig(pp, ev); const d = room.takeDrops(); outs.push({ seq: ev.seq, out: d ? Object.keys(d).join('+') : 'fired' }); };

  const target: V3 = [0, 12, 300];
  let look = { yaw: 0, pitch: 0 };
  let seq = p.sim.seq;
  const history: Command[] = [];
  const kit = new Accuracy(M4A1);
  const interval = cycleOf(M4A1) + 1;
  const warm = 120;
  let fired = 0, nextFire = Infinity, lastShot = -1;
  let base: { eye: V3; look: V3; from: V3 } | null = null;
  const corners = [[1, 1], [-1, -1], [1, -1], [-1, 1]] as const;
  const claims: Fire[] = [];
  for (let t = 0; t < warm + 600; t++) {
    if (t === 2) {
      const st = p.sim.walker.state;
      look = faceToward({ feet: [st.x, st.y, st.z], posture: p.sim.walker.posture }, target);
      p.sim.allowSnap();
    }
    if (t === warm - 4 && !base) {
      const f = p.cone.frame(p.sim.seq);
      if (f) {
        const c = cameraLook(f);
        // The posed muzzle: 6 to the side, 4 down, 6 ahead of the harness's head (within START_REACH_PLACEHOLDER 16).
        base = { eye: c.eye as V3, look: c.look as V3, from: [f.feet[0] + 6, f.feet[1] + EYE_HEIGHT - 4, f.feet[2] + 6] };
      }
    }
    const shooting = t >= warm && fired < total;
    const triggerOn = t >= warm && (fired < total || t <= lastShot + 3);
    if (t === warm) { kit.trigger(); nextFire = t; }
    kit.update(1 / 60, STILL);
    const cmd: Command = { seq: ++seq, forward: 0, right: 0, ...look, turn: 0, buttons: triggerOn ? Button.Trigger : 0, stance: 0, weapon: 0 };
    history.push(cmd);
    room.binary(1, encodeCommands({ viewTick: room.tick, commands: history.slice(-3) }));
    if (shooting && t >= nextFire && base) {
      const { eye, look: aim, from } = base;
      // The eye's aim point: where the bare look meets the plane the page's eye ray stopped on.
      const planeZ = on === 'panel' ? PANEL_Z : WALL_Z;
      const tt = (planeZ - eye[2]) / aim[2];
      const at: V3 = [eye[0] + aim[0] * tt, eye[1] + aim[1] * tt, eye[2] + aim[2] * tt];
      const line = unitV(sub(at, from));
      const depth = claimDepth({ eye, aim, from, dir: line, at });
      const k = depth === null || depth === undefined ? 1 : 1 / depth;
      const c = kit.cone(0, 1), [kx, ky] = corners[fired % 4]!;
      const dir = unitV(perturb(line, { offsetX: c.offsetX * k + 0.5 * c.radius * kx, offsetY: c.offsetY * k + 0.5 * c.radius * ky, radius: 0 }));
      kit.round(0, 'stand');                                     // the page blooms every round it fires
      const ev = { type: 'fire', seq, from, dir, eye, aim, weapon: 0, at, viewTick: room.tick } as Fire;
      claims.push(ev);
      room.text(1, ev);
      fired++;
      lastShot = t;
      nextFire = t + interval;
    }
    now += TICK_MS;
    room.step();
    if (fired >= total && outs.length >= total && t > lastShot + 3) break;
  }
  return { outs, refusals, claims, base: base! };
}

describe("R510 (CHARACTERISATION, green today): the room's aim-point clamp refuses every round whose page `at` stands on a see-through panel it looks through", () => {
  it('the control: a held burst whose at is on the wall behind the CHAINLINK_FENCE panel (where the room\'s eye query lands) -- every round taken', () => {
    const got = burst('wall');
    console.log(`R510 room control (at on the wall): ${got.outs.map((x) => x.out).join(' ')}`);
    expect(got.outs.length).toBe(12);
    expect(got.outs.filter((x) => x.out !== 'fired')).toEqual([]);
  });

  it('PINNED: a held burst whose at is on the CHAINLINK_FENCE panel, dir rolled about muzzle-to-at at the page\'s cone -- every round refused fire: cone: cone, roomAt on the wall, at on the panel', () => {
    const got = burst('panel');
    const eye = got.base.eye;
    const ats = got.claims.map((c) => Math.hypot(...sub(c.at!, eye)));
    console.log(`R510 room pinned (at on the panel): ${got.outs.map((x) => x.out).join(' ')}; page at ${ats[0]!.toFixed(1)} u from the eye`);
    expect(got.outs.length).toBe(12);
    expect(got.outs.map((x) => x.out), 'every round refused at the cone, each on its own').toEqual(Array(12).fill('fire: cone: cone'));
    const cone = got.refusals.filter((r) => r.why === 'fire: cone: cone');
    expect(cone.length, 'one refusal record a round').toBe(12);
    for (const r of cone) {
      expect(r.at![2], "the claim's at on the panel").toBeCloseTo(PANEL_Z, 3);
      expect(r.roomAt![2], "the room's aim point clamped to the wall behind it").toBeCloseTo(WALL_Z, 2);
      const offPage = angleDeg(r.dir!, sub(r.at!, r.from!)), offRoom = angleDeg(r.dir!, sub(r.roomAt!, r.from!));
      console.log(`R510 room refusal: at ${r.at!.map((v) => v.toFixed(2)).join(',')} roomAt ${r.roomAt!.map((v) => v.toFixed(2)).join(',')}; dir off the page's line ${offPage.toFixed(2)} deg, off the room's ${offRoom.toFixed(2)} deg`);
      // The finding's replays: 1 to 6 degrees off the page's line, 4 to 117 off the room's. Here the room's line is the
      // farther by more than a degree (the page's own cone, bloomed over the burst, sets the first; not bounded here).
      expect(offRoom, "degrees farther off the muzzle-to-room-point line the room judges it about than off the page's own").toBeGreaterThan(offPage + 1);
    }
  });
});
